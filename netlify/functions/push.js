// PARTFLOW 웹푸시 발송 함수 (의존성 없음, Node 18+)
// 2026-12-16 알림 정리: 받는 폰의 암호 키(keys)가 있으면 알림 내용(종류·이름·날짜)을 암호화해서 함께 보냄(RFC 8291 aes128gcm).
// 키가 없는 예전 구독은 예전처럼 내용 없이 보냄 → 폰에서 "새 알림이 있어요"로 표시.
const crypto = require('crypto');
// 비밀 키는 코드에 적지 않고 Netlify 환경변수에서만 읽어요 (VAPID_JWK 필수, VAPID_PUB 선택).
let VAPID_JWK = null;
try { VAPID_JWK = process.env.VAPID_JWK ? JSON.parse(process.env.VAPID_JWK) : null; } catch (e) { VAPID_JWK = null; }
const VAPID_PUB = process.env.VAPID_PUB || (VAPID_JWK && VAPID_JWK.x && VAPID_JWK.y
  ? Buffer.concat([Buffer.from([4]), Buffer.from(VAPID_JWK.x, 'base64url'), Buffer.from(VAPID_JWK.y, 'base64url')]).toString('base64url') : '');
const OK_HOSTS = [/\.googleapis\.com$/, /\.push\.apple\.com$/, /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];
const b64 = (b) => Buffer.from(b).toString('base64url');
const unb64 = (s) => Buffer.from(String(s || ''), 'base64url');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
function jwt(aud) {
  const head = b64(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'mailto:admin@partflow.app' }));
  const key = crypto.createPrivateKey({ key: VAPID_JWK, format: 'jwk' });
  const sig = crypto.sign('sha256', Buffer.from(head + '.' + body), { key, dsaEncoding: 'ieee-p1363' });
  return head + '.' + body + '.' + b64(sig);
}
// RFC 8291 메시지 암호화 (aes128gcm, 레코드 1개)
function encrypt(payload, p256dh, auth) {
  const uaPub = unb64(p256dh), authSecret = unb64(auth);
  if (uaPub.length !== 65 || authSecret.length < 16) throw new Error('keys');
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  const asPub = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(uaPub);
  const salt = crypto.randomBytes(16);
  const prkKey = hmac(authSecret, shared);
  const ikm = hmac(prkKey, Buffer.concat([Buffer.from('WebPush: info\0'), uaPub, asPub, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: aes128gcm\0'), Buffer.from([1])])).subarray(0, 16);
  const nonce = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: nonce\0'), Buffer.from([1])])).subarray(0, 12);
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const ct = Buffer.concat([c.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPub.length]), asPub, ct]);
}
async function sendOne(sub, msg) {
  const endpoint = typeof sub === 'string' ? sub : String((sub && (sub.ep || sub.endpoint)) || '');
  const keys = (sub && typeof sub === 'object' && sub.keys) || null;
  const u = new URL(endpoint);
  if (u.protocol !== 'https:' || !OK_HOSTS.some((r) => r.test(u.hostname))) return { ok: false, why: 'host' };
  const headers = { TTL: '86400', Urgency: 'high', Authorization: 'vapid t=' + jwt(u.origin) + ', k=' + VAPID_PUB };
  let body;
  if (msg && keys && keys.p256dh && keys.auth) {
    try { body = encrypt(JSON.stringify(msg), keys.p256dh, keys.auth); } catch (e) { body = undefined; }
  }
  if (body) { headers['Content-Encoding'] = 'aes128gcm'; headers['Content-Type'] = 'application/octet-stream'; headers['Content-Length'] = String(body.length); }
  else headers['Content-Length'] = '0';
  const r = await fetch(endpoint, { method: 'POST', headers, body });
  return { ok: r.status < 300, status: r.status, gone: r.status === 404 || r.status === 410, full: !!body };
}
// 알림 내용은 짧은 값만 허용 (종류 k, 이름 n, 날짜 d, 신청 종류 t, 결과 s, 메모 x, 가게 이름 b)
function cleanMsg(m) {
  if (!m || typeof m !== 'object') return null;
  const o = {};
  for (const k of ['k', 'n', 'd', 't', 's', 'x', 'b', 'r']) if (m[k] != null) o[k] = String(m[k]).slice(0, 60);
  return o.k ? o : null;
}
exports.handler = async (event) => {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Allow-Methods': 'POST,OPTIONS' };
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: cors, body: '' };
  if (event.httpMethod !== 'POST') return { statusCode: 405, headers: cors, body: '' };
  if (!VAPID_JWK || !VAPID_JWK.d || !VAPID_PUB) { console.error('push: VAPID_JWK 환경변수가 없거나 형식이 달라 알림을 보내지 않았어요'); return { statusCode: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ sent: 0, why: 'no_key' }) }; }
  let list = [], msg = null;
  try {
    const j = JSON.parse(event.body || '{}');
    list = [].concat(j.subs || [], j.endpoints || []).slice(0, 30);  // endpoints = 예전 앱(주소만), subs = 새 앱({ep, keys})
    msg = cleanMsg(j.msg);
  } catch (e) { return { statusCode: 400, headers: cors, body: 'bad' }; }
  const out = [];
  for (const s of list) { try { out.push(await sendOne(s, msg)); } catch (e) { out.push({ ok: false, why: 'err' }); } }
  return { statusCode: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ sent: out.filter((x) => x.ok).length, out }) };
};
// renote.js(10분 뒤 다시 알림)가 같이 씀
exports.sendOne = sendOne;
exports.cleanMsg = cleanMsg;
exports.hasKey = () => !!(VAPID_JWK && VAPID_JWK.d && VAPID_PUB);
