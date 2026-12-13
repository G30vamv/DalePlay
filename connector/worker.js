const demo = 'http://127.0.0.1:3190/';
if (typeof importScripts === 'function') importScripts('media.js');
const api = globalThis.browser ?? chrome;
const browserFamily = navigator.brave ? 'Brave' : navigator.userAgent.includes('Edg/') ? 'Edge' :
  navigator.userAgent.includes('Firefox/') ? 'Firefox' : navigator.userAgent.includes('OPR/') ? 'Opera' :
  navigator.userAgent.includes('Vivaldi/') ? 'Vivaldi' : navigator.userAgent.includes('Chrome/') ? 'Chrome' : 'Chromium';
let selected;
const host = 'app.daleplay.connector';
const home = 'https://daleplay-ny15.onrender.com/';
function indicate(tabId, text, title) {
  api.action.setBadgeText({ tabId, text }).catch(() => {});
  api.action.setTitle({ tabId, title }).catch(() => {});
}
function release(link) {
  clearTimeout(link.retry);
  clearTimeout(link.pulse);
  link.epoch++;
  const page = link.page;
  link.page = null;
  link.frameId = null;
  page?.disconnect();
}
function disconnect(reason = 'Conectar con DalePlay', badge = '') {
  const previous = selected;
  selected = null;
  if (!previous) return;
  release(previous);
  previous.native?.disconnect();
  indicate(previous.tabId, badge, reason);
}
function valid(link,epoch) {
  return selected === link && link.epoch === epoch;
}
function send(link,state) {
  if (link.busy) { link.queued = state; return; }
  link.busy = true;
  link.sent = link.epoch;
  link.native.postMessage({...state, sample:++link.sample, epoch:link.epoch,
    browser:browserFamily, media:link.wire, site:link.site, page:link.pageUrl, code:link.code});
}
function waitForPlayer(link,delay=300) {
  if (selected !== link) return;
  if (!link.last) return disconnect('Inicia el video o permite el reproductor incrustado.', '!');
  release(link);
  link.queued = null;
  indicate(link.tabId,'…','Esperando el siguiente video en este sitio');
  const pulse = () => {
    if (selected !== link || link.page) return;
    send(link,{...link.last,loading:true,paused:true,seeking:false});
    link.pulse = setTimeout(pulse,1000);
  };
  pulse();
  link.retry = setTimeout(()=>scan(link),delay);
}
async function scan(link) {
  const epoch = link.epoch;
  try {
    const tab = await api.tabs.get(link.tabId);
    if (!valid(link,epoch)) return;
    if (!tab.url || new URL(tab.url).origin !== link.origin) return disconnect('El sitio cambió. Crea una nueva sala.');
    const media = canonical(tab.url);
    const wire = media === home ? media : await wireIdentity(media);
    const frames = await api.scripting.executeScript({
      target: {tabId:link.tabId, allFrames:true}, files:['probe.js']
    });
    if (!valid(link,epoch)) return;
    const best = frames.filter(f=>f.result>0).sort((a,b)=>b.result-a.result)[0];
    if (!best || !Number.isInteger(best.frameId)) return waitForPlayer(link,1200);
    const current = await api.tabs.get(link.tabId);
    if (!valid(link,epoch)) return;
    if (!current.url || canonical(current.url)!==media) return waitForPlayer(link);
    Object.assign(link,{media,wire,pageUrl:episodeURL(tab.url),
      documentId:globalThis.browser ? undefined : best.documentId, frameId:best.frameId});
    const [result] = await api.scripting.executeScript({
      target:link.documentId ? {tabId:link.tabId,documentIds:[link.documentId]} :
        {tabId:link.tabId,frameIds:[link.frameId]}, files:['player.js']
    });
    if (!valid(link,epoch) || link.page) return;
    if (!result?.result) return waitForPlayer(link,1000);
    link.retry=setTimeout(()=>{if(valid(link,epoch)&&!link.page)waitForPlayer(link);},2000);
  } catch {
    if (valid(link,epoch)) waitForPlayer(link,1500);
  }
}
async function toggle(tab) {
  const same = selected?.tabId === tab.id;
  disconnect();
  if (same) return;
  const link = selected = {tabId:tab.id,epoch:1,sample:0};
  indicate(tab.id,'…','Buscando reproductor');
  try {
    link.origin = new URL(tab.url).origin;
    const media = canonical(tab.url);
    if (link.origin+'/' !== home && link.origin+'/' !== demo) {
      link.site = await wireIdentity(link.origin+'/');
    }
    const slot = 'invite:'+tab.id;
    const saved = (await api.storage.session.get(slot))[slot];
    if (saved?.until>Date.now() && saved.page===media) link.code=saved.code;
    if (tab.url.startsWith(home+'#d=')) {
      const params = new URLSearchParams(new URL(tab.url).hash.slice(1));
      const token = params.get('d');
      if (!params.has('v') && /^[\w-]{22}$/.test(token) && encode(decode(token))===token) {
        link.code=Array.from(decode(token),b=>b.toString(16).padStart(2,'0')).join('')
          .replace(/^(........)(....)(....)(....)(............)$/, '$1-$2-$3-$4-$5');
      }
    }
    if (selected===link) await scan(link);
  } catch {
    if (selected===link) disconnect('DalePlay no tiene acceso a esta pestaña','!');
  }
}
api.runtime.onMessage.addListener((msg,sender,reply)=>{
  if (!msg || !Number.isInteger(msg.tabId) || sender.url!==api.runtime.getURL('popup.html')) return;
  if (msg.type==='status') reply({connected:selected?.tabId===msg.tabId && Boolean(selected?.native)});
  else if (msg.type==='toggle') {
    api.tabs.get(msg.tabId).then(toggle).then(()=>reply({}),()=>reply({error:true}));
    return true;
  }
});
api.tabs.onUpdated.addListener((id,change,tab)=>{
  const link=selected;
  if (link?.tabId!==id) return;
  const url=change.url || tab.url;
  if (!url && change.status!=='complete') return;
  try {
    if (!url || new URL(url).origin!==link.origin) return disconnect('El sitio cambió. Crea una nueva sala.');
    if (link.last && (change.url && canonical(url)!==link.media || change.status==='complete' && !link.page)) {
      waitForPlayer(link);
    }
  } catch {disconnect('El sitio cambió. Crea una nueva sala.');}
});
async function navigate(link,page) {
  try {
    const tab=await api.tabs.get(link.tabId);
    if (selected!==link || !link.site || !tab.url || new URL(tab.url).origin!==link.origin ||
        !episodePage(page) || new URL(page).origin!==link.origin || canonical(tab.url)===page) return;
    await api.tabs.update(link.tabId,{url:page});
  } catch { if (selected===link) indicate(link.tabId,'!','Abre el mismo video que el anfitrión'); }
}
function connectNative(link) {
  const native = link.native = api.runtime.connectNative(host);
  native.onDisconnect.addListener(()=>{
    const failed = Boolean(api.runtime.lastError);
    if (selected===link) disconnect(failed?'Comprueba la instalación de DalePlay':'DalePlay se cerró','!');
  });
  native.onMessage.addListener(command=>{
    if (selected!==link) return;
    link.busy=false;
    if (command.action==='detach') return disconnect();
    if (command.action==='navigate') navigate(link,command.page);
    if (link.page && link.sent===link.epoch && !link.queued) {
      link.page.postMessage(command.action==='navigate'?{v:1,action:'idle'}:command);
    }
    if (link.queued) {
      const next=link.queued;
      link.queued=null;
      send(link,next);
    }
  });
}
api.runtime.onConnect.addListener(page=>{
  const link=selected;
  if (!link || link.page || page.sender?.tab?.id!==link.tabId ||
      page.sender.frameId!==link.frameId || (link.documentId && page.sender.documentId!==link.documentId) ||
      page.name!=='player-v1') return page.disconnect();
  clearTimeout(link.retry);
  clearTimeout(link.pulse);
  link.page=page;
  link.queued=null;
  if (!link.native) connectNative(link);
  page.onDisconnect.addListener(()=>{
    if (selected===link && link.page===page) waitForPlayer(link);
  });
  let first=true;
  page.onMessage.addListener(state=>{
    if (selected!==link || link.page!==page || state?.v!==1) return;
    if (first) {
      api.storage.session.remove('invite:'+link.tabId);
      indicate(link.tabId,'ON','Desconectar de DalePlay');
      first=false;
    }
    link.last=state;
    send(link,state);
  });
});
api.tabs.onRemoved.addListener(id=>{
  if (selected?.tabId===id) disconnect();
  api.storage.session.remove('invite:'+id);
});
