// PARTFLOW 10분 다시 알림 — 지시를 보낸 지 10분이 지나도 안 읽은 직원에게
//   1) 폰 알림을 한 번 더 보내고 (push.js와 같은 방식)
//   2) 알림톡(솔라피)을 보내요. 알림톡이 안 되면 솔라피가 문자로 대신 보내요.
// 비밀 값은 코드에 적지 않아요. 모두 Netlify 환경변수에서 읽고, 없으면 그 기능만 조용히 꺼져요.
//   PF_DB               (서버 혼자 돌 때) Firebase 주소 + /pf/ + 매장 코드
//   SOLAPI_API_KEY, SOLAPI_API_SECRET, SOLAPI_FROM(등록된 발신번호)  → 없으면 알림톡·문자 꺼짐
//   SOLAPI_PFID(카카오 채널 ID), SOLAPI_TEMPLATE_ID(승인된 템플릿) → 없으면 알림톡 대신 문자만
// 이 파일은 사장님 앱이 부르는 주소(/.netlify/functions/nag)이고, renote.js(5분마다 자동)도 같은 run()을 써요.
const crypto = require('crypto');
const push = require('./push.js');

const E = process.env;
const DB_OK = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.(firebaseio\.com|firebasedatabase\.app)\/pf\/[A-Za-z0-9_-]+$/;
const WAIT_MAX = 3 * 3600 * 1000;   // 3시간 넘게 밀린 건 보내지 않고 버려요
const ALIM_MAX = 10;                // 한 번 돌 때 알림톡·문자 최대 건수

function sk(n) { return String(n).replace(/[.$#\[\]\/]/g, '_'); }
function kst(t) { return new Date(t + 9 * 3600 * 1000).toISOString().slice(11, 16); }
function cleanDb(u) { u = String(u || '').trim().replace(/\/+$/, ''); return DB_OK.test(u) ? u : ''; }
function envDb() { return cleanDb(E.PF_DB); }

/* ── 알림톡 설정 ── */
function sol() {
  if (!E.SOLAPI_API_KEY || !E.SOLAPI_API_SECRET || !E.SOLAPI_FROM) return null;
  return { key: E.SOLAPI_API_KEY, secret: E.SOLAPI_API_SECRET, from: String(E.SOLAPI_FROM).replace(/\D/g, ''),
    pf: E.SOLAPI_PFID || '', tpl: E.SOLAPI_TEMPLATE_ID || '' };
}
// 직원 전화번호는 Firebase에 그대로 두지 않고 이 서버만 풀 수 있게 잠가서 맡겨요
function sealKey(c) { return crypto.createHash('sha256').update('pf-nag-v1|' + c.secret).digest(); }
function seal(c, s) {
  const iv = crypto.randomBytes(12), ci = crypto.createCipheriv('aes-256-gcm', sealKey(c), iv);
  const ct = Buffer.concat([ci.update(s, 'utf8'), ci.final()]);
  return Buffer.concat([iv, ct, ci.getAuthTag()]).toString('base64url');
}
function unseal(c, b) {
  try {
    const x = Buffer.from(String(b), 'base64url'); if (x.length < 29) return '';
    const d = crypto.createDecipheriv('aes-256-gcm', sealKey(c), x.subarray(0, 12));
    d.setAuthTag(x.subarray(x.length - 16));
    return Buffer.concat([d.update(x.subarray(12, x.length - 16)), d.final()]).toString('utf8');
  } catch (e) { return ''; }
}
function phone(p) { p = String(p || '').replace(/\D/g, ''); if (/^82/.test(p)) p = '0' + p.slice(2); return /^01\d{8,9}$/.test(p) ? p : ''; }

async function solSend(c, list) {   // list = [{to, name, b}]
  if (!list.length) return [];
  const date = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'), salt = crypto.randomBytes(16).toString('hex');
  const sig = crypto.createHmac('sha256', c.secret).update(date + salt).digest('hex');
  const messages = list.map((m) => {
    const b = m.b || '매장';
    const o = { to: m.to, from: c.from, text: '[' + b + '] ' + m.name + '님, 아직 확인하지 않은 지시가 있어요. 직원 앱을 열어 확인해 주세요.' };
    if (c.pf && c.tpl) o.kakaoOptions = { pfId: c.pf, templateId: c.tpl, disableSms: false, variables: { '#{가게}': b, '#{이름}': m.name } };
    return o;
  });
  const r = await fetch('https://api.solapi.com/messages/v4/send-many/detail', { method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'HMAC-SHA256 apiKey=' + c.key + ', date=' + date + ', salt=' + salt + ', signature=' + sig },
    body: JSON.stringify({ messages }) });
  let j = null; try { j = await r.json(); } catch (e) {}
  if (!r.ok) { console.error('nag: 솔라피 발송 실패', r.status, j && (j.errorCode || j.errorMessage)); return list.map(() => false); }
  const bad = new Set(((j && j.failedMessageList) || []).map((f) => f.to));
  return list.map((m) => !bad.has(m.to));
}

/* ── Firebase ── */
async function get(db, p) { const r = await fetch(db + '/' + p + '.json'); if (!r.ok) throw new Error('db ' + r.status); return r.json(); }
function put(db, p, v) { return fetch(db + '/' + p + '.json', { method: 'PUT', body: JSON.stringify(v) }).catch(() => {}); }
function del(db, p) { return fetch(db + '/' + p + '.json', { method: 'DELETE' }).catch(() => {}); }

// 밀린 "10분 뒤 확인" 목록을 처리해요. 사장님 앱(열려 있을 때 1분마다)과 renote.js(5분마다)가 불러요.
async function run(db, opt) {
  opt = opt || {};
  const now = opt.now || Date.now(), c = sol(), alimOk = !!(c && db === envDb());
  const nag = await get(db, 'push/nag');
  const res = { done: 0, push: 0, alim: 0 };
  if (!nag || typeof nag !== 'object') return res;
  let subs = null, alimLeft = ALIM_MAX;
  for (const id of Object.keys(nag)) {
    const e = nag[id];
    if (!e || typeof e !== 'object' || !e.dk || !e.ts) { await del(db, 'push/nag/' + id); continue; }
    if (+e.due > now) continue;
    await del(db, 'push/nag/' + id);              // 먼저 지워서 두 번 보내지 않게
    res.done++;
    if (now - +e.due > WAIT_MAX) continue;
    const dk = String(e.dk).replace(/[^0-9-]/g, '');
    const [seen, done, nd] = await Promise.all([get(db, 'seen/' + dk), get(db, 'done/' + dk), get(db, 'push/nagd/' + dk)].map((p) => p.catch(() => null)));
    const ids = Array.isArray(e.ids) ? e.ids : [], names = (Array.isArray(e.names) ? e.names : []).slice(0, 40);
    const unread = names.filter((nm) => {
      const k = sk(nm), s = (seen || {})[k];
      if (s && +s.ts >= +e.ts - 1000) return false;                         // 지시 화면을 열었음
      if (ids.some((i) => done && done[i] && done[i][k])) return false;     // 이미 완료 누름
      if (nd && nd[k] && +nd[k].ts >= +e.ts) return false;                   // 이미 다시 알림 보냄
      return true;
    });
    if (!unread.length) continue;
    if (!subs) subs = (await get(db, 'push').catch(() => null)) || {};
    const at = opt.at || kst(now), rec = {};
    unread.forEach((nm) => { rec[nm] = { ts: +e.ts, at: at, off: 1 }; });
    // 1) 폰 알림 다시
    if (push.hasKey()) {
      const msg = push.cleanMsg({ k: 'task', r: '1', b: e.b || '' });
      for (const k of Object.keys(subs)) {
        const s = subs[k];
        if (k.indexOf('s_') !== 0 || !s || !s.ep || unread.indexOf(s.name) < 0) continue;
        let o = null; try { o = await push.sendOne({ ep: s.ep, keys: s.keys || null }, msg); } catch (x) {}
        if (o && o.ok) { delete rec[s.name].off; res.push++; }
        if (o && o.gone) await del(db, 'push/' + k);
      }
    }
    // 2) 알림톡(안 되면 문자)
    if (alimOk && e.tel && typeof e.tel === 'object') {
      const L = [];
      unread.forEach((nm) => { const t = e.tel[sk(nm)]; const p = t && phone(unseal(c, t)); if (p && L.length < alimLeft) L.push({ to: p, nm: nm, name: String(nm).slice(0, 20), b: String(e.b || '').slice(0, 20) }); });
      if (L.length) {
        alimLeft -= L.length;
        const ok = await solSend(c, L).catch((x) => { console.error('nag: 솔라피 오류', x && x.message); return L.map(() => false); });
        L.forEach((m, i) => { if (ok[i]) { rec[m.nm].kt = 1; res.alim++; } else rec[m.nm].kf = 1; });
      }
    }
    await Promise.all(Object.keys(rec).map((nm) => put(db, 'push/nagd/' + dk + '/' + sk(nm), rec[nm])));
  }
  // 이틀 지난 기록 정리
  try {
    const r = await fetch(db + '/push/nagd.json?shallow=true'); const d = r.ok ? await r.json() : null;
    const old = new Date(now + 9 * 3600 * 1000 - 2 * 86400000).toISOString().slice(0, 10);
    if (d) for (const k of Object.keys(d)) if (k < old) await del(db, 'push/nagd/' + k);
  } catch (x) {}
  return res;
}

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Allow-Methods': 'POST,OPTIONS', 'content-type': 'application/json' };
function out(o) { return { statusCode: 200, headers: CORS, body: JSON.stringify(o) }; }

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: CORS, body: '' };
  if (event.httpMethod !== 'POST') return { statusCode: 405, headers: CORS, body: '' };
  let j = {}; try { j = JSON.parse(event.body || '{}'); } catch (e) { return { statusCode: 400, headers: CORS, body: '' }; }
  if (j.op === 'seal') {        // 사장님 앱이 지시를 보낼 때: 직원 번호를 잠가서 돌려줌
    const c = sol(); if (!c) return out({ on: false });
    const r = {}; let n = 0;
    Object.keys(j.phones || {}).slice(0, 40).forEach((nm) => { const p = phone(j.phones[nm]); if (p) { r[sk(nm)] = seal(c, p); n++; } });
    return out({ on: true, sealed: r, n });
  }
  if (j.op === 'run') {
    const db = cleanDb(j.db); if (!db) return out({ ok: false, why: 'db' });
    try { return out(Object.assign({ ok: true, server: !!envDb() }, await run(db))); } catch (e) { return out({ ok: false, why: 'err' }); }
  }
  if (j.op === 'info') return out({ alim: !!sol(), kakao: !!(sol() && E.SOLAPI_PFID && E.SOLAPI_TEMPLATE_ID), server: !!envDb(), push: push.hasKey() });
  return { statusCode: 400, headers: CORS, body: '' };
};
exports.run = run;
exports.envDb = envDb;
// 시험용
exports._t = { seal, unseal, phone, sk, kst, cleanDb };
