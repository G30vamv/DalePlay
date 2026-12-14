const el = id => document.getElementById(id);
const video = document.querySelector('video');
const statusText = value => { el('status').textContent = value; };
let media, session, source, browserSource;
function scope() {
  return browserSource?.site ? 'site:' + browserSource.site : media;
}
async function episodeKey(room) {
  const bytes = new TextEncoder().encode('episode-v1:'+room.code);
  const key = await crypto.subtle.digest('SHA-256', bytes);
  return crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt','decrypt']);
}
async function episodeData(room,url) {
  const tools = window.inviteTools;
  const page = tools.episodePage(url) ? url : null;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify({media,page}));
  const encrypted = await crypto.subtle.encrypt({name:'AES-GCM',iv},await episodeKey(room),plain);
  return tools.encode([...iv,...new Uint8Array(encrypted)]);
}
async function readEpisode(room,adapter,data) {
  const tools=window.inviteTools;
  const bytes=tools.decode(data);
  const decoded=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12)},await episodeKey(room),bytes.slice(12));
  const target=JSON.parse(new TextDecoder().decode(decoded));
  if (target.page && (!tools.episodePage(target.page) ||
      await tools.wireIdentity(new URL(target.page).origin+'/') !== adapter.site ||
      await tools.wireIdentity(target.page) !== target.media)) throw Error();
  return target;
}
async function announce(room) {
  if (!room.host || !room.key || !browserSource?.site || browserSource.loading) return;
  const current=media, serial=room.serial=(room.serial||0)+1;
  const data=await episodeData(room,browserSource.page);
  if (session!==room || serial!==room.serial || media!==current || browserSource.loading) return;
  send({type:'episode',data,playback:playback()});
}
async function suggest(room,page) {
  const current=room.token, video=media;
  room.suggesting=performance.now()+4000;
  const data=await episodeData(room,page);
  if (session===room && room.shared && room.token===current && video===media) {
    send({type:'suggest',data,current:current.slice(0,16)});
  }
}
async function acceptSuggestion(room,data) {
  const adapter=browserSource, serial=room.serial;
  if (!adapter?.site || room.hostOnly || !room.shared || adapter.loading) return;
  try {
    const target=await readEpisode(room,adapter,data);
    if (session===room && serial===room.serial && room.shared && !room.hostOnly &&
        !adapter.loading && target.page && target.media!==media) adapter.navigate(target.page);
  } catch { statusText('No se pudo comprobar el nuevo video.'); }
}
async function followEpisode(room,message) {
  const adapter = browserSource, data = message.episode;
  if (!message.host_online) return adapter.apply({paused:true});
  if (!('episode' in message)) return statusText('El servidor necesita actualizarse para sincronizar episodios.');
  if (!data) return statusText('Esperando el video del anfitrión…');
  room.latest = message;
  if (room.token !== data) {
    room.token = data;
    room.target = null;
    room.navigating = false;
    room.suggesting=0;
    try {
      const target=await readEpisode(room,adapter,data);
      if (session!==room || room.token!==data || browserSource!==adapter) return;
      room.target=target;
    } catch {
      if (session===room) {
        window.syncDiagnostics?.record('episode');
        statusText('Abre el mismo episodio que el anfitrión.');
      }
      return;
    }
  }
  if (!room.target || !room.latest.host_online) return;
  if (room.target.media !== media) {
    if (room.shared && room.suggesting>performance.now()) return;
    statusText('Esperando el mismo video que el anfitrión…');
    if (room.target.page && !room.navigating) {
      room.navigating = true;
      adapter.navigate(room.target.page);
    }
    return;
  }
  if (adapter.loading) return;
  room.navigating = false;
  adapter.follow(room.latest.playback,room.shared);
}
function updateEpisode(next) {
  if (!browserSource) return;
  const room = session;
  browserSource.loading = next.loading;
  if (next.loading) {
    if (room?.host && room.key) send({type:'playback',playback:{position:next.position,paused:true}});
    return;
  }
  const changed = media !== next.media;
  media = next.media;
  browserSource.page = next.page;
  if (!room) return;
  if (!room.host) {
    if (changed && room.shared && room.target && !room.navigating && room.target.media!==media && window.inviteTools.episodePage(next.page)) {
      suggest(room,next.page);
    } else if (room.latest) followEpisode(room,room.latest);
    return;
  }
  if (changed) {
    room.page = next.page?.startsWith('https://') ? next.page : null;
    room.invite = null;
    room.copyRequested = false;
    clearTimeout(room.linkTimer);
    el('room-link').hidden = true;
    el('room-link').value = '';
    el('public-page').checked = false;
    el('page-url').textContent = room.page || '';
    el('review').hidden = !room.page;
    el('copy-link').disabled = Boolean(room.page);
  }
  announce(room);
}
// Keep only the last hosted room, inside the app profile.
const recoveryKey = 'daleplay:last-host-v1';
function recovery() {
  if (!window.__TAURI__) return;
  try {
    const saved = JSON.parse(localStorage.getItem(recoveryKey));
    if (!saved) return;
    const valid = s => /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(s);
    if (!valid(saved.code) || !valid(saved.key) || !(saved.until > Date.now())) {
      localStorage.removeItem(recoveryKey);
      return;
    }
    if (saved.home === homeUrl() && saved.media === scope()) return saved;
  } catch {}
}
function remember(room) {
  if (!window.__TAURI__ || !room.host || !room.key || !room.code) return;
  try {
    const {key,code,home,hostOnly} = room;
    room.saved = Date.now();
    localStorage.setItem(recoveryKey, JSON.stringify({key,code,home,media:room.scope,hostOnly,until:room.saved+86400000}));
  } catch { el('info').textContent = 'No se pudo guardar la recuperación de la sala.'; }
}
function refreshRecovery(enabled = !el('create').disabled) {
  const saved = recovery();
  el('recovery').hidden = !enabled || !saved;
}
el('server').onchange = () => refreshRecovery();
el('forget-room').onclick = () => {
  localStorage.removeItem(recoveryKey);
  refreshRecovery();
};
el('resume-room').onclick = () => {
  const saved = recovery();
  if (saved) start(true, saved);
  else refreshRecovery();
};
refreshRecovery(false);
setInterval(() => { if (!session) refreshRecovery(); }, 60000);
function ready(value) {
  refreshRecovery(value);
  el('create').disabled = el('join').disabled = !value;
}

el('file').onchange = async () => {
  const file = el('file').files[0];
  if (!file || session || browserSource) return;
  media = null;
  ready(false);
  el('info').textContent = 'El archivo permanece en este equipo.';
  if (source) URL.revokeObjectURL(source);
  video.src = source = URL.createObjectURL(file);
  el('title').textContent = file.name;
  statusText('Comprobando archivo…');
  // Huella acotada para películas grandes. Nunca se transmite el nombre.
  const sample = new Blob([String(file.size), file.slice(0, 65536), file.slice(-65536)]);
  const digest = await crypto.subtle.digest('SHA-256', await sample.arrayBuffer());
  if (browserSource || file !== el('file').files[0]) return;
  media = 'file:' + Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
  if (video.readyState) loaded();
};
function loaded() {
  if (media && !session && !browserSource) {
    ready(true);
    statusText('Listo para compartir una sala');
  }
}
video.onloadedmetadata = loaded;
video.onerror = () => { ready(false); statusText('Este formato no se pudo reproducir'); };

function playback() {
  if (browserSource) return browserSource.read();
  return { position: video.currentTime, paused: video.paused || video.ended };
}
function applyControl({ paused, position }) {
  if (browserSource) return browserSource.apply({ paused, position });
  if (Number.isFinite(position) && position >= 0 && position <= video.duration) {
    if (session && !session.host) session.remoteSeek = position;
    video.currentTime = position;
  }
  if (paused === true) video.pause();
  if (paused === false && video.paused) {
    const room = session;
    video.play().catch(() => {
      if (session !== room) return;
      statusText('Pulsa reproducir para continuar');
      if (room?.host) send({ type: 'playback', playback: playback() });
    });
  }
}

// La app mantiene el único transporte de sala, sea cual sea el reproductor.
window.browserRoom = {
  updateEpisode,
  advance(page) {
    if (!session?.host || !session.key || !browserSource?.site || browserSource.loading ||
        !window.inviteTools.episodePage(page)) return false;
    browserSource.navigate(page);
    return true;
  },
  attach(adapter, identity, code) {
    if (session || browserSource || (source && !media && !video.error)) return false;
    adapter.previous = { media, title: el('title').textContent, server: el('server').selectedIndex };
    video.pause();
    video.hidden = true;
    browserSource = adapter;
    media = identity;
    el('server').selectedIndex = identity.startsWith('http://127.0.0.1:') ? 1 : 0;
    el('code').value = code || '';
    el('file').disabled = true;
    el('file').parentElement.hidden = true;
    el('title').textContent = 'Pestaña conectada';
    el('info').textContent = adapter.site ? 'Quien tenga el control puede cambiar el video de todos. Tu pestaña seguirá las páginas públicas del mismo sitio.' : 'Cada participante abre el mismo contenido en su navegador.';
    ready(true);
    statusText(code ? 'Invitación recibida. Pulsa Unirme.' : 'Listo para compartir una sala');
    return true;
  },
  detach() {
    if (!browserSource) return;
    const previous = browserSource.previous;
    browserSource = null;
    if (session) leave();
    media = previous.media;
    el('code').value = '';
    el('server').selectedIndex = previous.server;
    video.hidden = el('file').parentElement.hidden = el('file').disabled = el('server').disabled = false;
    el('title').textContent = previous.title;
    el('info').textContent = 'El archivo permanece en este equipo.';
    ready(Boolean(media && video.readyState));
    statusText(media ? 'Archivo local seleccionado' : 'Pestaña desconectada');
  },
  control(change) {
    if (!browserSource) return;
    if (!session || session.host) return applyControl(change);
    if (!session.shared || (browserSource.site && session.target?.media !== media)) return;
    if (change.position != null) send({ type: 'seek', position: change.position });
    if (change.paused != null) send({ type: 'set_paused', paused: change.paused });
  },
  report() {
    if (browserSource && !browserSource.loading && session?.host && session.key) send({ type: 'playback', playback: playback() });
  },
  canControl() { return !session || session.host || session.shared; },
  isGuest() { return Boolean(session && !session.host); }
};
function send(data) {
  if (session?.socket.readyState === WebSocket.OPEN) session.socket.send(JSON.stringify(data));
}
video.addEventListener('seeked', event => {
  const room = session;
  if (browserSource || !room || room.host) return;
  const local = room.remoteSeek == null || Math.abs(video.currentTime - room.remoteSeek) > .55;
  room.remoteSeek = null;
  if (local && room.shared && event.isTrusted && navigator.userActivation.isActive && !video.ended) {
    send({ type: 'seek', position: video.currentTime });
  }
});
el('host-only').onchange = () => {
  if (!session?.host || !session.key) return;
  session.hostOnly = el('host-only').checked;
  remember(session);
  send({ type: 'set_controls', shared: !session.hostOnly });
};
for (const event of ['play', 'pause']) {
  video.addEventListener(event, e => {
    if (browserSource || !session || session.host || !session.shared || !e.isTrusted || !navigator.userActivation.isActive ||
        video.ended || video.seeking || video.paused !== (event === 'pause') || video.paused === session.paused) return;
    send({ type: 'set_paused', paused: video.paused });
  });
}
for (const event of ['playing','pause','waiting','seeked','seeking','ended']) {
  video.addEventListener(event, () => {
    if (!browserSource && session?.host && session.key) send({ type: 'playback', playback: playback() });
  });
}
function leave() {
  const previous = session;
  session = null;
  clearInterval(previous?.ping);
  clearTimeout(previous?.retry);
  previous?.socket.close();
  el('share').value = '';
  el('links').hidden = el('room-link').hidden = true;
  el('room-link').value = '';
  el('public-page').checked = false;
  el('page-url').textContent = '';
  el('code').value = '';
  clearTimeout(previous?.linkTimer);
  el('room').hidden = true;
  el('home').hidden = el('file').disabled = el('server').disabled = false;
  statusText('Sala cerrada');
  refreshRecovery();
  if (browserSource) {
    ready(false);
    el('file').disabled = true;
    browserSource.cancel();
  }
}

// En WebView, Rust conecta únicamente a los dos servidores de la aplicación.
function transport(address) {
  if (!window.__TAURI__) return new WebSocket(address);
  const { Channel, invoke } = window.__TAURI__.core;
  const id = crypto.getRandomValues(new Uint32Array(1))[0];
  const events = new Channel();
  const socket = {
    readyState: 0,
    send(text) { invoke('room_message', { id, text }).catch(() => socket.close()); },
    close() {
      if (socket.readyState === 3) return;
      socket.readyState = 3;
      invoke('room_message', { id, text: null }).catch(() => {});
      socket.onclose?.();
    }
  };
  events.onmessage = data => {
    if (socket.readyState === 3) return;
    if (data === 'close') return socket.close();
    if (data === 'open') {
      socket.readyState = 1;
      socket.onopen();
    } else socket.onmessage({ data });
  };
  invoke('open_room', { id, online: address.startsWith('wss:'), events }).catch(() => socket.close());
  return socket;
}
function connect(room) {
  const socket = room.socket = transport(el('server').value);
  socket.onopen = () => {
    if (session !== room || room.socket !== socket) return;
    send({ type: room.host ? (room.key ? 'resume' : 'create') : 'join',
      media:room.scope, code: room.code, key: room.key, playback: playback() });
    function ping() {
      if (browserSource && window.syncDiagnostics?.enabled()) {
        room.probe = performance.now();
        room.nonce = Math.floor(room.probe) >>> 0;
        send({type:'probe',nonce:room.nonce});
      } else send({type:'ping'});
    }
    room.ping = setInterval(() => {
      ping();
      if (Date.now() - (room.saved || 0) > 60000) remember(room);
    },15000);
    room.measure = ping;
  };
  socket.onmessage = ({ data }) => {
    if (session !== room || room.socket !== socket) return;
    const message = JSON.parse(data);
    if (message.type === 'error') {
      if (room.attempt && room.attempt < 10 &&
          ['No se encontró la sala.', 'El anfitrión sigue conectado.'].includes(message.message)) return socket.close();
      leave();
      statusText(message.message);
    } else if (message.type === 'invite_saved' && room.invite?.id === message.id) {
      clearTimeout(room.linkTimer);
      if (room.copyRequested) showLink(room, room.home + '#s=' + room.invite.token);
      room.copyRequested = false;
    } else if (message.type === 'pong' && message.nonce === room.nonce && room.probe != null) {
      room.rtt = Math.min(60000,Math.round(performance.now()-room.probe));
      room.probe = null;
      if (room.rtt > 1500) window.syncDiagnostics?.record('latency');
    } else if (message.type === 'joined') {
      if (browserSource && window.syncDiagnostics?.enabled()) room.measure();
      room.attempt = 0;
      room.key = message.key;
      if (room.host) {
        el('host-setting').hidden = false;
        send({ type: 'set_controls', shared: !room.hostOnly });
      }
      el('share').value = room.code = message.code;
      remember(room);
      announce(room);
      if (browserSource && room.host) {
        el('links').hidden = false;
        el('page-url').textContent = room.page || '';
        el('review').hidden = !room.page;
        el('copy-link').disabled = Boolean(room.page && !el('public-page').checked);
        if (room.invite) registerLink(room);
      }
    } else if (message.type === 'suggest' && room.host) {
      acceptSuggestion(room,message.data);
    } else if (message.type === 'seek' && room.host && !room.hostOnly) {
      applyControl({ position: message.position });
    } else if (message.type === 'set_paused' && room.host && !room.hostOnly) {
      applyControl({ paused: message.paused });
    } else if (message.type === 'state') {
      room.shared = Boolean(message.shared_controls && message.host_online);
      room.paused = message.playback.paused;
      statusText((room.host ? 'Anfitrión' : 'Invitado') + ' · ' + message.participants + ' en la sala');
      if (room.host) return;
      const { position, paused } = message.playback;
      if (!room.shared && message.host_online) statusText('Solo controla el anfitrión');
      if (browserSource?.site) followEpisode(room,message);
      else if (browserSource) browserSource.follow(message.playback, room.shared);
      else applyControl({ paused, position: !video.seeking && Math.abs(position - video.currentTime) >
        (paused ? .12 : .55) ? position : undefined });
      if (!message.host_online) statusText('Esperando al anfitrión');
    }
  };
  socket.onclose = () => {
    if (session !== room || room.socket !== socket) return;
    window.syncDiagnostics?.record('disconnect');
    clearInterval(room.ping);
    room.shared = false;
    if (!room.host) applyControl({ paused: true });
    if (++room.attempt > 12) {
      leave();
      return statusText('Servidor no disponible');
    }
    statusText('Reconectando…');
    room.retry = setTimeout(() => connect(room), Math.min(room.attempt * 1000, 8000));
  };
}
function homeUrl() {
  return el('server').selectedIndex === 1 ? 'http://127.0.0.1:3190/' : 'https://daleplay-ny15.onrender.com/';
}
function showLink(room, link) {
  if (room !== session || (room.page && !el('public-page').checked)) return;
  el('copy-link').disabled = false;
  el('room-link').hidden = false;
  el('room-link').value = link;
  el('room-link').select();
  Promise.resolve().then(() => navigator.clipboard.writeText(link)).then(() => {
    if (room === session) el('info').textContent = 'Enlace copiado.';
  }).catch(() => { if (room === session) el('info').textContent = 'Copia el enlace seleccionado.'; });
}
function registerLink(room) {
  const {id,data} = room.invite;
  send({type:'save_invite',id,data});
  clearTimeout(room.linkTimer);
  room.linkTimer = setTimeout(() => {
    if (room !== session) return;
    room.copyRequested = false;
    el('info').textContent = 'El servidor no confirmó el enlace. Puedes compartir el código.';
    el('copy-link').disabled = false;
  }, 8000);
}
el('public-page').onchange = () => {
  const enabled = el('public-page').checked;
  el('copy-link').disabled = !enabled;
  if (!enabled && session) {
    session.copyRequested = false;
    clearTimeout(session.linkTimer);
    el('room-link').hidden = true;
    el('room-link').value = '';
  }
};
el('copy-link').onclick = async () => {
  const room = session;
  if (!room?.host || !room.code || !browserSource || (room.page && !el('public-page').checked)) return;
  const tools = window.inviteTools;
  const compact = tools.encode(Uint8Array.from(room.code.match(/[a-f0-9]{2}/gi), s => parseInt(s,16)));
  if (!room.page) return showLink(room, room.home + (media === room.home ? '#d=' : '#m=') + compact);
  el('copy-link').disabled = true;
  try {
    const page = room.page;
    if (tools.publicPage(page) !== page || await tools.wireIdentity(page) !== media) throw Error();
    const invite = await tools.sealInvite(room);
    if (room !== session || room.page !== page) return;
    room.invite = invite;
    room.copyRequested = true;
    if (session === room && el('public-page').checked) registerLink(room);
    else room.copyRequested = false;
  } catch {
    el('copy-link').disabled = false;
    el('info').textContent = 'No se puede compartir esa dirección. Usa el código.';
  }
};
async function readCode(text) {
  if (!text.includes('://')) return text;
  if (!browserSource || !text.startsWith(homeUrl() + '#')) throw Error();
  const params = new URLSearchParams(new URL(text).hash.slice(1));
  const tools = window.inviteTools;
  if (params.has('s')) {
    const online = el('server').selectedIndex === 0;
    const invite = await tools.resolveInvite(params.get('s'), id =>
      window.__TAURI__.core.invoke('lookup_invitation', {online,id}));
    if (await tools.wireIdentity(invite.page) !== media &&
        await tools.wireIdentity(new URL(invite.page).origin+'/') !== browserSource.site) throw Error();
    return invite.code;
  }
  const compact = params.get('m') || params.get('d');
  if (!compact) return params.get('daleplay');
  if (!/^[\w-]{22}$/.test(compact)) throw Error();
  return Array.from(tools.decode(compact), b => b.toString(16).padStart(2,'0')).join('')
    .replace(/^(........)(....)(....)(....)(............)$/, '$1-$2-$3-$4-$5');
}
async function start(host, saved) {
  if (!media || session || el('create').disabled) return;
  const origin = browserSource, home = homeUrl();
  let code;
  if (!host) {
    try { code = await readCode(el('code').value.trim()); }
    catch { return statusText('Comprueba el enlace, el servidor y el video conectado.'); }
    if (session || browserSource !== origin || home !== homeUrl() || !media) return;
  }
  if (!host && !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(code)) return statusText('Revisa el código');
  el('room').hidden = false;
  el('home').hidden = el('server').disabled = el('file').disabled = true;
  statusText('Conectando…');
  el('host-setting').hidden = true;
  el('host-only').checked = Boolean(saved?.hostOnly);
  session = { host, home, scope:scope(), page: media !== home && browserSource?.page?.startsWith('https://') ? browserSource.page : null, hostOnly: Boolean(saved?.hostOnly), key:saved?.key, code: host ? saved?.code : code, attempt: saved ? 1 : 0 };
  connect(session);
}
el('create').onclick = () => start(true);
el('join').onclick = () => start(false);
el('leave').onclick = leave;
el('copy').onclick = async () => {
  el('share').select();
  try {
    await navigator.clipboard.writeText(el('share').value);
    el('info').textContent = 'Código copiado.';
  } catch {
    el('info').textContent = 'Copia el código seleccionado.';
  }
};
