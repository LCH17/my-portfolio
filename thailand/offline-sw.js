/* Offline snapshots for the public Thailand itinerary only.
   Google Maps links and OpenStreetMap tiles are intentionally not cached. */
const ROOT=new URL(self.registration.scope);
const PREFIX='thailand-2027-offline-';
const PAGE=new URL('index.html',ROOT).href;
const MARKER=new URL('__offline_complete__',ROOT).href;
let activeName, downloadInProgress=false;
async function activeCache(){
  if(activeName){const c=await caches.open(activeName);if(await c.match(MARKER))return c;activeName=null;}
  const names=(await caches.keys()).filter(k=>k.startsWith(PREFIX)).sort().reverse();
  for(const name of names){
    const c=await caches.open(name);
    if(await c.match(MARKER)){activeName=name;return c;}
  }
  return null;
}
async function status(){
  const c=await activeCache();
  if(!c)return {state:'empty'};
  const info=await (await c.match(MARKER)).json();
  const keys=await c.keys();
  if(keys.length!==info.count+2 || !await c.match(PAGE))return {state:'empty'};
  return {state:'ready',...info};
}
self.addEventListener('install',e=>e.waitUntil(self.skipWaiting()));
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
function validAsset(raw){
  const u=new URL(raw,ROOT);
  return u.origin===ROOT.origin&&u.pathname.startsWith(ROOT.pathname)&&/\.(?:jpe?g|png|webp|svg|css|js|json|woff2)$/i.test(u.pathname)&&!u.search&&!u.hash?u.href:null;
}
async function timedFetch(request,ms){
  const ctrl=new AbortController(),id=setTimeout(()=>ctrl.abort(),ms);
  try{return await fetch(request,{signal:ctrl.signal});}finally{clearTimeout(id);}
}
async function saveSnapshot(data,port){
  if(downloadInProgress){port.postMessage({state:'error',message:'另一個下載正在進行'});return;}
  downloadInProgress=true;let name;
  try{
    if(typeof data.html!=='string'||!data.html.startsWith('<!DOCTYPE html>')||data.html.length>3000000)throw Error('行程資料不完整');
    const assets=[...new Set((data.assets||[]).map(validAsset).filter(Boolean))];
    if(!assets.length||assets.length>150)throw Error('插圖清單不完整');
    name=PREFIX+Date.now();
    const c=await caches.open(name);
    await c.put(PAGE,new Response(data.html,{headers:{'Content-Type':'text/html; charset=utf-8'}}));
    let completed=0, cursor=0;
    const results=await Promise.allSettled(Array.from({length:4},async()=>{
      while(cursor<assets.length){
        const url=assets[cursor++];
        const res=await timedFetch(new Request(url,{cache:'reload',credentials:'same-origin'}),30000);
        if(!res.ok)throw Error('無法下載 '+new URL(url).pathname.split('/').pop());
        await c.put(url,res);
        port.postMessage({state:'progress',done:++completed,total:assets.length});
      }
    }));
    const failed=results.find(x=>x.status==='rejected');if(failed)throw failed.reason;
    const info={savedAt:Date.now(),count:assets.length};
    await c.put(MARKER,new Response(JSON.stringify(info),{headers:{'Content-Type':'application/json'}}));
    activeName=name;
    for(const key of await caches.keys())if(key.startsWith(PREFIX)&&key!==name)await caches.delete(key);
    port.postMessage({state:'ready',...info});
  }catch(err){
    if(name)await caches.delete(name);
    port.postMessage({state:'error',message:err.message||'下載失敗'});
  }finally{downloadInProgress=false;}
}
self.addEventListener('message',e=>{
  const port=e.ports[0];if(!port)return;
  if(e.data?.type==='THAILAND_STATUS')e.waitUntil(status().then(x=>port.postMessage(x)).catch(()=>port.postMessage({state:'empty'})));
  else if(e.data?.type==='THAILAND_DOWNLOAD')e.waitUntil(saveSnapshot(e.data,port));
});
self.addEventListener('fetch',e=>{
  const r=e.request,u=new URL(r.url);
  if(r.method!=='GET'||u.origin!==ROOT.origin||!u.pathname.startsWith(ROOT.pathname))return;
  const nav=r.mode==='navigate'&&(u.pathname===ROOT.pathname||u.pathname===ROOT.pathname+'index.html');
  const asset=validAsset(u.href);
  if(!nav&&!asset)return;
  e.respondWith((async()=>{
    const c=await activeCache();
    if(!c)return fetch(r);
    const backup=await c.match(nav?PAGE:asset);
    try{
      const res=await timedFetch(r,backup?4500:25000);
      if(res.ok||!backup)return res;
    }catch(err){if(!backup)throw err;}
    return backup;
  })());
});
