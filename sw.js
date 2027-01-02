/* PACE service worker: makes the app installable and shows schedule alerts.
   Pages always load fresh from the network (falls back to a cached copy only when offline). */
const CACHE='pace-shell-v3';
self.addEventListener('install',e=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('fetch',e=>{
  const r=e.request;
  /* a call recording sent with Android's Share button: keep it on this phone until Leads uses it */
  if(r.method==='POST'&&new URL(r.url).searchParams.get('share')==='rec'&&new URL(r.url).origin===self.location.origin){
    e.respondWith((async()=>{const staff=new URL(r.url).searchParams.get('app')==='staff';
      try{const d=await r.formData(),c=await caches.open('pace-share');let i=0;
        for(const f of d.getAll('rec'))if(f&&f.size&&f.size<40*1048576)await c.put('./__rec/'+Date.now()+'-'+(i++),new Response(f,{headers:{'content-type':f.type||'audio/mp4','x-name':encodeURIComponent(f.name||'call.m4a'),'x-at':String(f.lastModified||Date.now())}}))}catch(_){}
      return Response.redirect('./?'+(staff?'app=staff&':'')+'shared=1',303)})());
    return;
  }
  if(r.method!=='GET'||r.mode!=='navigate')return;
  e.respondWith(fetch(r).then(res=>{const c=res.clone();caches.open(CACHE).then(x=>x.put(r,c));return res})
    .catch(()=>caches.match(r).then(m=>m||caches.match('./'))));
});
/* schedule alerts */
self.addEventListener('push',e=>{
  let d={};try{d=e.data?e.data.json():{}}catch(_){d={body:e.data&&e.data.text()}}
  e.waitUntil(self.registration.showNotification(d.title||'PACE IIT & Medical',{
    body:d.body||'Your schedule has been updated.',icon:'icon-192.png',badge:'icon-192.png',
    tag:d.tag||'pace-schedule',renotify:true,data:{url:d.url||'./'}}));
});
self.addEventListener('notificationclick',e=>{
  e.notification.close();
  const url=new URL((e.notification.data&&e.notification.data.url)||'./',self.registration.scope).href;
  e.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(L=>{
    for(const c of L){if(c.url.split('#')[0]===url.split('#')[0]&&'focus' in c)return c.focus()}
    return clients.openWindow(url);
  }));
});
