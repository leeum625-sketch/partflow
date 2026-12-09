const CACHE = 'partflow-v14';
const FILES = ['./partflow-final.html','./partflow-launcher.html','./partflow-staff.html','./manifest.json','./icon.svg'];

self.addEventListener('install', function(e){
  e.waitUntil(caches.open(CACHE).then(function(c){return c.addAll(FILES);}));
  self.skipWaiting();
});

self.addEventListener('activate', function(e){
  e.waitUntil(caches.keys().then(function(keys){
    return Promise.all(keys.filter(function(k){return k!==CACHE;}).map(function(k){return caches.delete(k);}));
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

self.addEventListener('push', function(e){
  e.waitUntil(self.registration.showNotification('PARTFLOW', {body:'새 알림이 있어요. 눌러서 확인하세요.', tag:'pf', icon:'icon.svg', badge:'icon.svg', renotify:true})
    .then(function(){ try{ if(self.navigator&&self.navigator.setAppBadge) return self.navigator.setAppBadge(1); }catch(x){} }));
});
self.addEventListener('notificationclick', function(e){
  e.notification.close();
  e.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(function(cs){
    if(cs.length){ try{ if(self.navigator&&self.navigator.clearAppBadge) self.navigator.clearAppBadge(); }catch(x){} return cs[0].focus(); }
    return self.clients.openWindow('./');
  }));
});
