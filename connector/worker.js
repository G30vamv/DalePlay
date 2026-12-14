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
  clearTimeout(link.endTimer);
  link.endTimer = link.nextPage = null;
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
  clearTimeout(previous.timeout);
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
    nextPage:state.ended && !state.loading && !state.ad ? link.nextPage : null,
    browser:browserFamily, media:link.wire, site:link.site, page:link.pageUrl, code:link.code});
}
// Only inspect links. Do not click arbitrary controls or invent episode URLs.
function episodeLinks() {
  const label = /^(?:siguiente (?:episodio|cap[ií]tulo)|(?:episodio|cap[ií]tulo) siguiente|next episode|pr[oó]ximo (?:episodio|cap[ií]tulo))$/i;
  return [...document.querySelectorAll('a[href],link[rel~="next"][href]')]
    .filter(a => a.relList.contains('next') || [a.title,a.getAttribute('aria-label'),a.textContent]
      .some(text => label.test(text?.trim())))
    .map(a => a.href).slice(0,20);
}
function watchEnd(link,state) {
  if (!state.ended || state.ad || state.seeking || !link.site) {
    clearTimeout(link.endTimer);
    link.endTimer = link.nextPage = null;
    return;
  }
  if (link.endTimer) return;
  const epoch = link.epoch;
  // Give the site's own autoplay priority.
  const timer = link.endTimer = setTimeout(async () => {
    try {
      const [frame] = await api.scripting.executeScript({target:{tabId:link.tabId},func:episodeLinks});
      const tab = await api.tabs.get(link.tabId);
      if (!valid(link,epoch) || link.endTimer!==timer || !tab.url || canonical(tab.url)!==link.media) return;
      const links = new Set(frame.result.filter(url => episodePage(url) &&
        new URL(url).origin===link.origin && canonical(url)!==link.media));
      if (links.size===1) link.nextPage = [...links][0];
    } catch { /* Leave the site's own navigation in control. */ }
  },1500);
}
function waitForPlayer(link,delay=300) {
  if (selected !== link) return;
  if (!link.last) {
    if (Date.now()-link.started > 6500) return disconnect('No se encontró el video. Inicia la reproducción y permite el sitio del reproductor.', '!');
    release(link);
    indicate(link.tabId,'…','Buscando el video. Inicia la reproducción si está detenido.');
    link.retry = setTimeout(()=>scan(link),700);
    return;
  }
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
    if (!frames.length && !link.last) return disconnect('Sin acceso al video. Revisa los permisos de la extensión.', '!');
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
    if (valid(link,epoch) && !link.last) return disconnect('No se pudo acceder al reproductor. Revisa los permisos y vuelve a conectar.', '!');
    if (valid(link,epoch)) waitForPlayer(link,1500);
  }
}
async function toggle(tab) {
  const same = selected?.tabId === tab.id;
  disconnect();
  if (same) return;
  const link = selected = {tabId:tab.id,epoch:1,sample:0,started:Date.now()};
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
  if (msg.type==='status') reply({active:selected?.tabId===msg.tabId,
    connected:selected?.tabId===msg.tabId && Boolean(selected.confirmed && selected.page)});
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
  indicate(link.tabId,'…','Video encontrado. Esperando confirmación de DalePlay…');
  link.timeout=setTimeout(()=>{
    if (selected===link && !link.confirmed) disconnect('La app no confirmó la conexión. Cierra otras copias de DalePlay y vuelve a conectar.', '!');
  },12000);
  const native = link.native = api.runtime.connectNative(host);
  native.onDisconnect.addListener(()=>{
    const error = api.runtime.lastError?.message || '';
    if (selected!==link) return;
    if (/host not found|no such native application/i.test(error)) {
      return disconnect('El navegador no encuentra el conector. Abre DalePlay y vuelve a vincular este navegador desde «Instalar extensión».','!');
    }
    if (/forbidden|not allowed/i.test(error)) {
      return disconnect('Este conector no está autorizado. Usa la extensión incluida con tu versión de DalePlay.','!');
    }
    disconnect(link.confirmed ? 'Se perdió la conexión con DalePlay. Vuelve a conectar la pestaña.'
      : 'El conector no respondió. Comprueba que solo haya una app abierta y desconecta otras pestañas de DalePlay.','!');
  });
  native.onMessage.addListener(command=>{
    if (selected!==link) return;
    link.busy=false;
    if (command.connected && link.page && link.sent===link.epoch && link.confirmed!==link.epoch) {
      link.confirmed=link.epoch;
      clearTimeout(link.timeout);
      api.storage.session.remove('invite:'+link.tabId);
      indicate(link.tabId,'ON','Pestaña conectada a DalePlay.');
    }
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
  page.onMessage.addListener(state=>{
    if (selected!==link || link.page!==page || state?.v!==1) return;
    watchEnd(link,state);
    link.last=state;
    send(link,state);
  });
});
api.tabs.onRemoved.addListener(id=>{
  if (selected?.tabId===id) disconnect();
  api.storage.session.remove('invite:'+id);
});
