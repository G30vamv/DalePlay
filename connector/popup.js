(async () => {
  const api = globalThis.browser ?? chrome;
  const [tab] = await api.tabs.query({active:true, currentWindow:true});
  const get = id => document.getElementById(id);
  const request = type => api.runtime.sendMessage({type,tabId:tab.id});
  const origins = ['http://*/*','https://*/*'];
  const status = text => get('status').textContent = text;
  const connect = get('connect');
  async function refresh() {
    const {connected,active=connected} = await request('status');
    const full = await api.permissions.contains({origins});
    connect.textContent = connected ? 'Desconectar pestaña' : active ? 'Cancelar conexión' : full ? 'Conectar pestaña' : 'Conectar con acceso limitado';
    const title = await api.action.getTitle({tabId:tab.id});
    get('status').dataset.connected = String(connected);
    status(connected ? '✓ Pestaña conectada. Ahora puedes crear una sala o unirte desde DalePlay.' :
      title === 'DalePlay Connector' ? 'Abre el video y conecta esta pestaña.' : title);
    get('origins').replaceChildren();
    const all = get('all');
    const site = get('site');
    const url = new URL(tab.url);
    const permission = {origins:[url.protocol+'//'+url.hostname+'/*']};
    site.hidden = url.origin+'/'===home || url.hostname==='127.0.0.1' || await api.permissions.contains(permission);
    site.onclick = async () => {
      const granted = await api.permissions.request(permission);
      await refresh();
      if (!granted) status('Se mantiene el acceso limitado.');
    };
    all.hidden = get('why').hidden = full || active;
    get('limited').hidden = full;
    if (full) return;
    all.onclick = async () => {
      all.disabled = true;
      try {
        if (await api.permissions.request({origins})) await connect.onclick();
        else status('Se mantiene el acceso limitado.');
      } catch { status('El navegador no concedió el permiso.'); }
      finally { all.disabled = false; }
    };
    const frames = await api.scripting.executeScript({
      target:{tabId:tab.id,allFrames:true},
      func:()=>[...document.querySelectorAll('iframe[src]')].filter(f=>f.clientWidth && f.clientHeight).map(f=>{ try {return new URL(f.src).origin;} catch {return null;} }).filter(Boolean)
    }).catch(()=>[]);
    const seen = new Set();
    for (const src of frames.flatMap(f=>f.result || [])) {
      let url;
      try { url = new URL(src); } catch { continue; }
      if (!['https:','http:'].includes(url.protocol) || url.origin === new URL(tab.url).origin || seen.has(url.origin)) continue;
      seen.add(url.origin);
      const permission = {origins:[url.protocol+'//'+url.hostname+'/*']};
      if (await api.permissions.contains(permission)) continue;
      const button = document.createElement('button');
      button.textContent = 'Permitir reproductor de ' + url.hostname;
      button.onclick = async () => { await api.permissions.request(permission); await refresh(); };
      get('origins').append(button);
    }
  }
  connect.onclick = async () => {
    connect.disabled = true;
    try {
      if ((await request("toggle"))?.error) throw Error();
      await refresh();
      for (const ms of [350,900,1800,4500,8000,13000]) setTimeout(refresh,ms);
    } catch { status("No se pudo conectar. Reabre el panel y comprueba la app."); }
    finally { connect.disabled = false; }
  };
  const home = 'https://daleplay-ny15.onrender.com/';
  if (tab.url?.startsWith(home + '#m=')) {
    status('Enlace sin dirección pública. Abre el mismo video, conecta su pestaña y pega el enlace en la app.');
    connect.hidden = true;
  } else if (tab.url?.startsWith(home + '#s=')) {
    const open = get('open');
    open.hidden = false;
    connect.hidden = true;
    status('Consulta el destino con DalePlay antes de abrir el video.');
    open.onclick = async () => {
      open.disabled = true;
      try {
        const invite = await resolveInvite(tab.url.slice(home.length + 3), async id =>
          (await api.runtime.sendNativeMessage('app.daleplay.connector', {v:1,lookup:id})).data);
        status(invite.page);
        open.textContent = 'Abrir video y preparar la sala';
        open.onclick = async () => {
          await api.storage.session.set({['invite:'+tab.id]:{...invite,until:Date.now()+600000}});
          await api.tabs.update(tab.id,{url:invite.page});
        };
      } catch { status('No se pudo consultar el enlace. Desconecta la pestaña anterior o pega el enlace en la app.'); }
      finally { open.disabled = false; }
    };
  } else {
    if (!/^https?:\/\//.test(tab?.url || "")) {
      connect.hidden = true;
      return status("Abre una página web con audio o video.");
    }
    await refresh();
    if (tab.url?.startsWith(home + '#d=')) status('Conecta la demo y pulsa Unirme en la app.');
  }
})();
const demo = 'https://daleplay-ny15.onrender.com/';
const roomPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
