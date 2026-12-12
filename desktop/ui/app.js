const el = id => document.getElementById(id);
const video = document.querySelector('video');
const statusText = value => { el('status').textContent = value; };
let media, session, source;
function ready(value) {
  el('create').disabled = el('join').disabled = !value;
}

el('file').onchange = async () => {
  const file = el('file').files[0];
  if (!file || session) return;
  media = null;
  ready(false);
  if (source) URL.revokeObjectURL(source);
  video.src = source = URL.createObjectURL(file);
  el('title').textContent = file.name;
  statusText('Comprobando archivo…');
  // Huella acotada para películas grandes. Nunca se transmite el nombre.
  const sample = new Blob([String(file.size), file.slice(0, 65536), file.slice(-65536)]);
  const digest = await crypto.subtle.digest('SHA-256', await sample.arrayBuffer());
  if (file !== el('file').files[0]) return;
  media = 'file:' + Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
  if (video.readyState) loaded();
};
function loaded() {
  if (media && !session) {
    ready(true);
    statusText('Listo para compartir una sala');
  }
}
video.onloadedmetadata = loaded;
video.onerror = () => { ready(false); statusText('Este formato no se pudo reproducir'); };

function playback() {
  return { position: video.currentTime, paused: video.paused || video.seeking || video.readyState < 3 };
}
function send(data) {
  if (session?.socket.readyState === WebSocket.OPEN) session.socket.send(JSON.stringify(data));
}
video.addEventListener('seeked', event => {
  const room = session;
  if (!room || room.host) return;
  const local = room.remoteSeek == null || Math.abs(video.currentTime - room.remoteSeek) > .55;
  room.remoteSeek = null;
  if (local && room.shared && event.isTrusted && navigator.userActivation.isActive && !video.ended) {
    send({ type: 'seek', position: video.currentTime });
  }
});
el('host-only').onchange = () => {
  if (!session?.host || !session.key) return;
  session.hostOnly = el('host-only').checked;
  send({ type: 'set_controls', shared: !session.hostOnly });
};
for (const event of ['play', 'pause']) {
  video.addEventListener(event, e => {
    if (!session || session.host || !session.shared || !e.isTrusted || !navigator.userActivation.isActive ||
        video.ended || video.seeking || video.paused !== (event === 'pause') || video.paused === session.paused) return;
    send({ type: 'set_paused', paused: video.paused });
  });
}
for (const event of ['playing','pause','waiting','seeked','seeking','ended']) {
  video.addEventListener(event, () => {
    if (session?.host && session.key) send({ type: 'playback', playback: playback() });
  });
}
function leave() {
  const previous = session;
  session = null;
  clearInterval(previous?.ping);
  clearTimeout(previous?.retry);
  previous?.socket.close();
  el('share').value = '';
  el('room').hidden = true;
  el('home').hidden = el('file').disabled = el('server').disabled = false;
  statusText('Sala cerrada');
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
    if (session !== room) return;
    send({ type: room.host ? (room.key ? 'resume' : 'create') : 'join',
      media, code: room.code, key: room.key, playback: playback() });
    room.ping = setInterval(() => send({ type: 'ping' }), 15000);
  };
  socket.onmessage = ({ data }) => {
    if (session !== room) return;
    const message = JSON.parse(data);
    if (message.type === 'error') {
      if (room.attempt && room.attempt < 10 &&
          ['No se encontró la sala.', 'El anfitrión sigue conectado.'].includes(message.message)) return socket.close();
      leave();
      statusText(message.message);
    } else if (message.type === 'joined') {
      room.attempt = 0;
      room.key = message.key;
      if (room.host) {
        el('host-setting').hidden = false;
        send({ type: 'set_controls', shared: !room.hostOnly });
      }
      el('share').value = room.code = message.code;
    } else if (message.type === 'seek' && room.host && !room.hostOnly) {
      if (Number.isFinite(message.position) && message.position >= 0 && message.position <= video.duration) {
        video.currentTime = message.position;
      }
    } else if (message.type === 'set_paused' && room.host && !room.hostOnly) {
      if (message.paused) video.pause();
      else video.play().catch(() => {
        if (session !== room || room.socket !== socket) return;
        statusText('Pulsa reproducir para permitir el inicio');
        send({ type: 'playback', playback: playback() });
      });
    } else if (message.type === 'state') {
      room.shared = Boolean(message.shared_controls && message.host_online);
      room.paused = message.playback.paused;
      statusText((room.host ? 'Anfitrión' : 'Invitado') + ' · ' + message.participants + ' en la sala');
      if (room.host) return;
      const { position, paused } = message.playback;
      if (!room.shared && message.host_online) statusText('Solo controla el anfitrión');
      if (!video.seeking && Math.abs(position - video.currentTime) > (paused ? .12 : .55)) {
        room.remoteSeek = position;
        video.currentTime = position;
      }
      if (paused) video.pause();
      else if (video.paused) video.play().catch(() => statusText('Pulsa reproducir para continuar'));
      if (!message.host_online) statusText('Esperando al anfitrión');
    }
  };
  socket.onclose = () => {
    if (session !== room) return;
    clearInterval(room.ping);
    room.shared = false;
    if (!room.host) video.pause();
    if (++room.attempt > 12) {
      leave();
      return statusText('Servidor no disponible');
    }
    statusText('Reconectando…');
    room.retry = setTimeout(() => connect(room), Math.min(room.attempt * 1000, 8000));
  };
}
function start(host) {
  const code = el('code').value.trim();
  if (!host && !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(code)) return statusText('Revisa el código');
  el('room').hidden = false;
  el('home').hidden = el('server').disabled = el('file').disabled = true;
  statusText('Conectando…');
  el('host-setting').hidden = true;
  el('host-only').checked = false;
  session = { host, hostOnly: false, code: host ? undefined : code, attempt: 0 };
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
