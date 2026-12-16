// PARTFLOW 10분 다시 알림 — 5분마다 자동으로 돌아요 (netlify.toml의 schedule).
// 사장님 앱을 닫아 둬도 동작하려면 Netlify 환경변수 PF_DB(Firebase 주소 + /pf/ + 매장 코드)가 있어야 해요.
// PF_DB가 없으면 아무것도 하지 않고 끝나요. 실제 처리는 nag.js의 run()이 해요.
const nag = require('./nag.js');

exports.handler = async () => {
  const db = nag.envDb();
  if (!db) { console.log('renote: PF_DB가 없어 건너뜀 (사장님 앱이 열려 있을 때만 다시 알림)'); return { statusCode: 200, body: '' }; }
  try { const r = await nag.run(db); if (r.done) console.log('renote:', JSON.stringify(r)); }
  catch (e) { console.error('renote: 실패', e && e.message); }
  return { statusCode: 200, body: '' };
};
