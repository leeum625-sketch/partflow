// PARTFLOW 웹푸시 발송 함수 (의존성 없음, Node 18+)
// 본문 없는 푸시만 보냄 → 앱의 서비스워커가 "새 알림" 표시. 내용은 앱이 열릴 때 가져옴.
const crypto = require('crypto');
const VAPID_PUB = process.env.VAPID_PUB || 'BGZg4nnL3DQUhEhz944b2cRUyELZN8yfAdFX7YgLuVkyiAvssWrwS0LCdVXQgAIqZqTjNs2Eowbr6CnYm9ScqiM';
const VAPID_JWK = JSON.parse(process.env.VAPID_JWK || '{"kty":"EC","x":"ZmDiecvcNBSESHP3jhvZxFTIQtk3zJ8B0VftiAu5WTI","y":"iAvssWrwS0LCdVXQgAIqZqTjNs2Eowbr6CnYm9ScqiM","crv":"P-256","d":"uQUJsCKIOtuet60h4nxq4QWWoooE1Dw8v2BxNaOY6vM"}');
const OK_HOSTS = [/\.googleapis\.com$/, /\.push\.apple\.com$/, /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];
const b64 = (b) => Buffer.from(b).toString('base64url');
function jwt(aud) {
  const head = b64(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'mailto:admin@partflow.app' }));
  const key = crypto.createPrivateKey({ key: VAPID_JWK, format: 'jwk' });
  const sig = crypto.sign('sha256', Buffer.from(head + '.' + body), { key, dsaEncoding: 'ieee-p1363' });
  return head + '.' + body + '.' + b64(sig);
}
async function sendOne(endpoint) {
  const u = new URL(endpoint);
  if (u.protocol !== 'https:' || !OK_HOSTS.some((r) => r.test(u.hostname))) return { endpoint: u.hostname, ok: false, why: 'host' };
  const r = await fetch(endpoint, { method: 'POST', headers: { TTL: '3600', Urgency: 'normal', 'Content-Length': '0', Authorization: 'vapid t=' + jwt(u.origin) + ', k=' + VAPID_PUB } });
  return { ok: r.status < 300, status: r.status, gone: r.status === 404 || r.status === 410 };
}
exports.handler = async (event) => {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Allow-Methods': 'POST,OPTIONS' };
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: cors, body: '' };
  if (event.httpMethod !== 'POST') return { statusCode: 405, headers: cors, body: '' };
  let list = [];
  try { list = (JSON.parse(event.body || '{}').endpoints || []).slice(0, 30); } catch (e) { return { statusCode: 400, headers: cors, body: 'bad' }; }
  const out = [];
  for (const ep of list) { try { out.push(await sendOne(String(ep))); } catch (e) { out.push({ ok: false, why: 'err' }); } }
  return { statusCode: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ sent: out.filter((x) => x.ok).length, out }) };
};
