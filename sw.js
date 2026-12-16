const CACHE = 'partflow-v17';
const STATE = 'pf-state';            // 안 읽은 개수·언어·앱 주소를 담는 작은 저장소 (지우지 않음)
const FILES = ['./partflow-final.html','./partflow-launcher.html','./partflow-staff.html','./manifest.json','./icon.svg'];

self.addEventListener('install', function(e){
  e.waitUntil(caches.open(CACHE).then(function(c){return c.addAll(FILES);}));
  self.skipWaiting();
});

self.addEventListener('activate', function(e){
  e.waitUntil(caches.keys().then(function(keys){
    return Promise.all(keys.filter(function(k){return k!==CACHE&&k!==STATE;}).map(function(k){return caches.delete(k);}));
  }));
  self.clients.claim();
});

self.addEventListener('fetch', function(e){
  if(e.request.method!=='GET') return;
  e.respondWith(
    fetch(e.request).then(function(res){
      var copy=res.clone();
      caches.open(CACHE).then(function(c){c.put(e.request,copy);}).catch(function(){});
      return res;
    }).catch(function(){
      return caches.match(e.request,{ignoreSearch:true}).then(function(m){return m||caches.match('./partflow-final.html');});
    })
  );
});

/* ═══ 🔔 알림 ═══
   n    = 앱을 마지막으로 연 뒤 새로 온 알림 수
   keep = 앱이 알려 준 "아직 처리할 일" 수 (사장님: 승인할 직원 + 답할 신청)
   아이콘 숫자 = keep + n  → 앱을 열면 n=0, keep은 앱이 다시 계산해 보내 줌 */
var KEY = './__pf_state';
function stGet(){
  return caches.open(STATE).then(function(c){return c.match(KEY);})
    .then(function(r){return r?r.json():null;}).catch(function(){return null;})
    .then(function(s){ s=s||{}; s.n=s.n|0; s.keep=s.keep|0; s.lang=s.lang||'ko'; s.home=s.home||{}; return s; });
}
function stPut(s){ return caches.open(STATE).then(function(c){return c.put(KEY,new Response(JSON.stringify(s),{headers:{'content-type':'application/json'}}));}).catch(function(){}); }
function badge(v){
  try{
    var nv=self.navigator;
    if(v>0&&nv&&nv.setAppBadge) return nv.setAppBadge(v).catch(function(){});
    if(nv&&nv.clearAppBadge) return nv.clearAppBadge().catch(function(){});
  }catch(x){}
  return Promise.resolve();
}

// 직원에게 가는 알림은 직원이 고른 언어로 (사장님 알림은 한국어)
var TX = {
  ko:{again:'🔔 아직 안 읽은 지시가 있어요',task:['📣 새 지시가 왔어요','눌러서 오늘 할 일을 확인하세요.'],ok:['🎉 가입이 승인됐어요','계약서를 확인해 주세요.'],rok:'✅ 신청이 승인됐어요',rno:'❌ 신청이 거절됐어요',def:['새 알림이 있어요','눌러서 확인하세요.'],off:'휴무',swap:'근무 교대',extra:'추가 근무'},
  en:{again:'🔔 You have unread tasks',task:['📣 New tasks for you','Tap to see today\'s tasks.'],ok:['🎉 You\'re approved','Please check your contract.'],rok:'✅ Your request was approved',rno:'❌ Your request was declined',def:['New notification','Tap to open.'],off:'Day off',swap:'Shift swap',extra:'Extra shift'},
  vi:{again:'🔔 Bạn còn việc chưa đọc',task:['📣 Có việc mới','Chạm để xem việc hôm nay.'],ok:['🎉 Bạn đã được duyệt','Vui lòng xem hợp đồng.'],rok:'✅ Yêu cầu đã được duyệt',rno:'❌ Yêu cầu bị từ chối',def:['Có thông báo mới','Chạm để xem.'],off:'Nghỉ',swap:'Đổi ca',extra:'Làm thêm'},
  zh:{again:'🔔 还有未读的任务',task:['📣 有新任务','点击查看今天的任务。'],ok:['🎉 已通过审核','请查看合同。'],rok:'✅ 申请已批准',rno:'❌ 申请被拒绝',def:['有新通知','点击查看。'],off:'休息',swap:'换班',extra:'加班'},
  ne:{again:'🔔 नपढिएको काम बाँकी छ',task:['📣 नयाँ काम आयो','आजको काम हेर्न थिच्नुहोस्।'],ok:['🎉 तपाईं स्वीकृत हुनुभयो','कृपया सम्झौता हेर्नुहोस्।'],rok:'✅ अनुरोध स्वीकृत भयो',rno:'❌ अनुरोध अस्वीकृत भयो',def:['नयाँ सूचना','हेर्न थिच्नुहोस्।'],off:'बिदा',swap:'सिफ्ट साट्ने',extra:'थप काम'},
  uz:{again:'🔔 O‘qilmagan topshiriq bor',task:['📣 Yangi topshiriq','Bugungi ishlarni ko‘rish uchun bosing.'],ok:['🎉 Siz tasdiqlandingiz','Shartnomani ko‘rib chiqing.'],rok:'✅ So‘rovingiz tasdiqlandi',rno:'❌ So‘rovingiz rad etildi',def:['Yangi xabar','Ochish uchun bosing.'],off:'Dam olish',swap:'Smena almashish',extra:'Qo‘shimcha smena'},
  th:{again:'🔔 ยังมีงานที่ยังไม่ได้อ่าน',task:['📣 มีงานใหม่','แตะเพื่อดูงานวันนี้'],ok:['🎉 อนุมัติแล้ว','กรุณาตรวจสอบสัญญา'],rok:'✅ คำขอได้รับการอนุมัติ',rno:'❌ คำขอถูกปฏิเสธ',def:['มีการแจ้งเตือนใหม่','แตะเพื่อเปิด'],off:'วันหยุด',swap:'สลับกะ',extra:'กะเพิ่ม'},
  km:{again:'🔔 នៅមានការងារមិនទាន់អាន',task:['📣 មានការងារថ្មី','ចុចដើម្បីមើលការងារថ្ងៃនេះ។'],ok:['🎉 អ្នកត្រូវបានអនុម័ត','សូមពិនិត្យកិច្ចសន្យា។'],rok:'✅ សំណើត្រូវបានអនុម័ត',rno:'❌ សំណើត្រូវបានបដិសេធ',def:['មានការជូនដំណឹងថ្មី','ចុចដើម្បីបើក។'],off:'ថ្ងៃឈប់',swap:'ប្តូរវេន',extra:'វេនបន្ថែម'},
  id:{again:'🔔 Ada tugas yang belum dibaca',task:['📣 Ada tugas baru','Ketuk untuk melihat tugas hari ini.'],ok:['🎉 Anda sudah disetujui','Silakan periksa kontrak Anda.'],rok:'✅ Permintaan disetujui',rno:'❌ Permintaan ditolak',def:['Ada notifikasi baru','Ketuk untuk membuka.'],off:'Libur',swap:'Tukar shift',extra:'Shift tambahan'},
  mn:{again:'🔔 Уншаагүй даалгавар байна',task:['📣 Шинэ даалгавар ирлээ','Өнөөдрийн ажлыг харахын тулд дарна уу.'],ok:['🎉 Таныг баталлаа','Гэрээгээ шалгана уу.'],rok:'✅ Хүсэлт батлагдлаа',rno:'❌ Хүсэлт татгалзагдлаа',def:['Шинэ мэдэгдэл','Нээхийн тулд дарна уу.'],off:'Амралт',swap:'Ээлж солих',extra:'Нэмэлт ээлж'},
  ru:{again:'🔔 Есть непрочитанные задания',task:['📣 Новые задания','Нажмите, чтобы посмотреть задания на сегодня.'],ok:['🎉 Вас приняли','Пожалуйста, проверьте договор.'],rok:'✅ Заявка одобрена',rno:'❌ Заявка отклонена',def:['Новое уведомление','Нажмите, чтобы открыть.'],off:'Выходной',swap:'Обмен сменой',extra:'Доп. смена'}
};
var RQ = {off:'🏖 휴무 신청',swap:'🔄 근무 교대 요청',extra:'➕ 추가 근무 가능'};
function md(d){ var m=String(d||'').match(/^\d{4}-(\d{2})-(\d{2})/); return m?(+m[1])+'/'+(+m[2]):String(d||''); }
function cut(s,n){ s=String(s||''); return s.length>n?s.slice(0,n)+'…':s; }

// 받은 내용(m) → 알림 제목·문구·태그·열 화면
function compose(m, s){
  var L = TX[s.lang]||TX.ko, nm = cut(m.n,20);
  switch(m.k){
    case 'join': return {app:'o',tab:'today',tag:'pf-join-'+nm,title:'🆕 가입 신청 · '+nm+'님',body:'직원 앱에 가입했어요. 눌러서 승인해 주세요.'};
    case 'req':  return {app:'o',tab:'today',tag:'pf-req-'+nm+'-'+m.d+'-'+m.t,title:(RQ[m.t]||'📝 직원 신청')+' · '+nm+'님',body:md(m.d)+(m.x?' · '+cut(m.x,40):'')+' · 눌러서 답해 주세요.'};
    case 'task': return {app:'s',tab:'task',tag:'pf-task',loud:1,title:m.r?L.again:L.task[0],body:(m.b?cut(m.b,20)+' · ':'')+L.task[1]};
    case 'ok':   return {app:'s',tab:'contract',tag:'pf-ok',title:L.ok[0],body:(m.b?cut(m.b,20)+' · ':'')+L.ok[1]};
    case 'res':  return {app:'s',tab:'sched',tag:'pf-res-'+m.d+'-'+m.t,title:m.s==='ok'?L.rok:L.rno,body:md(m.d)+' '+(L[m.t]||'')};
  }
  return {app:'',tab:'',tag:'pf',title:'PARTFLOW',body:L.def[0]+' · '+L.def[1]};
}

self.addEventListener('push', function(e){
  var m={};
  try{ if(e.data) m=e.data.json()||{}; }catch(x){ m={}; }   // 예전 방식(내용 없는 푸시)이면 m={} → 기본 문구
  e.waitUntil(stGet().then(function(s){
    var c=compose(m,s); s.n++; var total=s.keep+s.n;
    return stPut(s).then(function(){
      // 누를 때까지 화면에 남김(requireInteraction) + 강한 진동. 폰·브라우저에 따라 무시될 수 있음(아이폰은 둘 다 무시)
      var o={body:c.body,tag:c.tag,renotify:true,requireInteraction:true,silent:false,icon:'icon-192.png',badge:'icon.svg',data:{app:c.app,tab:c.tab}};
      o.vibrate=c.loud?[500,150,500,150,500,150,1000]:[400,150,400,150,800];
      return self.registration.showNotification(c.title,o);
    }).then(function(){ return badge(total); });
  }));
});

function appUrl(app, s){
  if(app==='o') return s.home.o||'./partflow-final.html';
  if(app==='s') return s.home.s||'./partflow-staff.html';
  return s.home.s||s.home.o||'./partflow-final.html';
}
self.addEventListener('notificationclick', function(e){
  e.notification.close();
  var d=e.notification.data||{};
  e.waitUntil(Promise.all([stGet(), self.clients.matchAll({type:'window',includeUncontrolled:true})]).then(function(r){
    var s=r[0], cs=r[1], want=d.app==='o'?'partflow-final':d.app==='s'?'partflow-staff':'';
    var hit=cs.filter(function(c){return !want||c.url.indexOf(want)>=0;})[0];
    if(hit){ if(d.tab) hit.postMessage({pf:'go',tab:d.tab}); return hit.focus(); }
    return self.clients.openWindow(appUrl(d.app,s).split('#')[0]+(d.tab?'#pf='+d.tab:''));
  }));
});

// 앱이 열리면 "봤어요" 신호 → 새 알림 수 0, 아이콘은 처리할 일 수만, 그 앱 알림은 알림 센터에서 정리
self.addEventListener('message', function(e){
  var m=e.data||{}; if(m.pf!=='seen') return;
  var job=stGet().then(function(s){
    s.n=0; s.keep=Math.max(0,m.keep|0);
    if(m.lang&&TX[m.lang]) s.lang=m.lang;
    if((m.app==='o'||m.app==='s')&&m.url) s.home[m.app]=String(m.url).split('#')[0];
    return stPut(s).then(function(){ return badge(s.keep); })
      .then(function(){ return self.registration.getNotifications(); })
      .then(function(ns){ ns.forEach(function(n){ var a=(n.data||{}).app; if(!a||a===m.app) n.close(); }); });
  });
  if(e.waitUntil) e.waitUntil(job);
});
