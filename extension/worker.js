const demo = chrome.runtime.getManifest().homepage_url;
const testVideo = 'https://media.w3.org/2010/05/sintel/trailer.webm';
const online = demo.startsWith('https://');
const endpoint = new URL('/room', demo);
endpoint.protocol = online ? 'wss:' : 'ws:';
const sessions = new Map();
const pendingInvites = new Map();
const retention = 24 * 60 * 60 * 1000;
const storageReady = chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });

async function savedRoom(media, code) {
  await storageReady;
  const saved = await chrome.storage.local.get(null);
  let latest = null;
  const expired = [];
  for (const [name, room] of Object.entries(saved)) {
    if (!name.startsWith('room:')) continue;
    if ((room.server ?? 'http://127.0.0.1:3190/') !== demo) continue;
    if (Date.now() - room.updated >= retention) {
      expired.push(name);
      continue;
    }
    if (room.media !== media || (code && room.code !== code)) continue;
    if ([...sessions.values()].some(s => s.key && s.code === room.code)) continue;
    if (!latest || room.updated > latest.updated) latest = room;
  }
  if (expired.length) await chrome.storage.local.remove(expired);
  return latest;
}

function remember(session, playback) {
  if (!session.key || !playback || !Number.isFinite(playback.position)) return;
  const { media, key, code } = session;
  const updated = Date.now();
  if (session.saved?.paused === playback.paused &&
      Math.abs(session.saved.position - playback.position) < 0.01 &&
      updated - session.savedAt < 60000) return;
  session.saved = playback;
  session.savedAt = updated;
  storageReady.then(() => chrome.storage.local.set({
    ['room:' + code]: { media, code, key, playback, updated, server: demo }
  })).then(() => { session.saveFailed = false; }).catch(() => {
    session.saved = null;
    session.saveFailed = true;
  });
}

const videoIdPattern = /^[A-Za-z0-9_-]{11}$/;
const roomPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function invitationLink(media, code) {
  if (!code) return null;
  const url = new URL(media);
  const params = new URLSearchParams({ daleplay: code });
  if (media === testVideo) {
    params.set('sample', 'sintel');
  } else if (media !== demo) {
    const video = url.searchParams.get('v');
    if (url.origin !== 'https://www.youtube.com' || url.pathname !== '/watch' ||
        !videoIdPattern.test(video || '')) return null;
    params.set('v', video);
  }
  return demo + '#' + params;
}

function mediaIdentity(rawUrl) {
  const url = new URL(rawUrl);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Abre una página con un reproductor web.');
  const videoId = url.hostname === 'www.youtube.com' && url.searchParams.get('v');
  return url.origin + url.pathname + (videoId ? '?v=' + encodeURIComponent(videoId) : '');
}

function stop(tabId) {
  const session = sessions.get(tabId);
  if (!session) return;
  if (session.saved) {
    session.savedAt = 0;
    remember(session, session.saved);
  }
  sessions.delete(tabId);
  clearTimeout(session.retry);
  clearInterval(session.heartbeat);
  clearTimeout(session.recoveryTimeout);
  session.socket?.close();
  chrome.tabs.sendMessage(tabId, { type: 'set_role', role: null }).catch(() => {});
}

function send(session, data) {
  if (session.socket?.readyState === WebSocket.OPEN) session.socket.send(JSON.stringify(data));
}

function connect(session) {
  const { tabId } = session;
  const socket = new WebSocket(endpoint);
  session.socket = socket;

  socket.onopen = async () => {
    const playback = session.resumePlayback ?? (session.role === 'host'
      ? (session.recovery ? { position: session.recovery.position, paused: true } :
        (await chrome.tabs.sendMessage(tabId, { type: 'read_player' }).catch(() => null))?.playback)
      : undefined);
    if (sessions.get(tabId) !== session || session.socket !== socket) return;
    if (session.role === 'host' && !playback) {
      session.error = 'El reproductor se cerró. Sal de la sala y vuelve a crearla.';
      socket.close();
      return;
    }
    const type = session.role === 'guest' ? 'join' : session.key ? 'resume' : 'create';
    send(session, { type, code: session.code, media: session.media, key: session.key, playback });
    session.heartbeat = setInterval(() => send(session, { type: 'ping' }), 15000);
  };

  socket.onmessage = async ({ data }) => {
    if (sessions.get(tabId) !== session || session.socket !== socket) return;
    const message = JSON.parse(data);
    if (message.type === 'error') {
      if (message.message === 'No se encontró la sala.' && session.role === 'guest' &&
          session.attempts < 20) {
        socket.close();
        return;
      }
      if (message.message === 'El anfitrión sigue conectado.' && session.key) {
        socket.close();
        return;
      }
      session.error = message.message;
      socket.close();
    }
    if (message.type === 'joined') {
      session.code = message.code;
      session.key = message.key;
      delete session.resumePlayback;
      session.connected = true;
      session.attempts = 0;
    }
    if (message.type === 'state') {
      session.participants = message.participants;
      session.hostOnline = message.host_online;
      if (session.recovery) return;
      if (session.role === 'host') remember(session, message.playback);
      if (session.role === 'guest') {
        const result = await chrome.tabs.sendMessage(tabId, {
          type: 'apply_playback', playback: message.playback
        }).catch(() => null);
        session.blocked = Boolean(result?.blocked);
        session.playerMissing = !result;
      }
    }
  };

  socket.onclose = () => {
    if (sessions.get(tabId) !== session || session.socket !== socket) return;
    clearInterval(session.heartbeat);
    session.connected = false;
    if (session.error) return;
    if ((!online && !session.code) || ++session.attempts > 20) {
      session.error = 'No se pudo conectar con el servidor de DalePlay.';
      return;
    }
    const delay = online ? Math.min(8000, 1000 * 2 ** (session.attempts - 1)) : 1000;
    session.retry = setTimeout(() => connect(session), delay);
  };
}

async function recoverSeek(session, position, paused) {
  if (session.recovery || Date.now() - (session.lastRecovery || 0) < 30000) return;
  const tab = await chrome.tabs.get(session.tabId);
  const url = new URL(tab.url);
  if (url.origin !== 'https://www.youtube.com' || url.pathname !== '/watch' ||
      mediaIdentity(tab.url) !== session.media || sessions.get(session.tabId) !== session) return;
  url.searchParams.set('t', Math.floor(position) + 's');
  const recovery = { position, paused, url: url.href };
  session.recovery = recovery;
  session.lastRecovery = Date.now();
  session.recoveryTimeout = setTimeout(() => {
    if (session.recovery === recovery) {
      delete session.recovery;
      session.playerMissing = true;
    }
  }, 25000);
  try {
    if (tab.url === recovery.url) await chrome.tabs.reload(session.tabId);
    else await chrome.tabs.update(session.tabId, { url: recovery.url });
  } catch {
    clearTimeout(session.recoveryTimeout);
    delete session.recovery;
  }
}

async function restoreSeek(session) {
  const { tabId, recovery } = session;
  if (recovery.restoring) return;
  recovery.restoring = true;
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['player.js'] });
    while (sessions.get(tabId) === session && session.recovery === recovery) {
      const selected = await chrome.tabs.sendMessage(tabId, { type: 'select_player' });
      if (!selected?.error) {
        const restored = await chrome.tabs.sendMessage(tabId, { type: 'restore_seek',
          position: recovery.position, paused: recovery.paused });
        if (restored?.ready) {
          const result = await chrome.tabs.sendMessage(tabId, { type: 'set_role', role: session.role });
          if (sessions.get(tabId) !== session || session.recovery !== recovery) return;
          if (session.role === 'host') send(session, { type: 'playback', playback: result.playback });
          clearTimeout(session.recoveryTimeout);
          delete session.recovery;
          session.playerMissing = false;
          return;
        }
      }
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  } catch {
    if (session.recovery === recovery) recovery.restoring = false;
  }
}

async function start(tabId, role, code, invite) {
  if (sessions.has(tabId)) throw new Error('Ya hay una sala abierta en esta pestaña.');
  const tab = await chrome.tabs.get(tabId);
  const media = mediaIdentity(tab.url);
  if (online && media !== demo && media !== testVideo) {
    const video = new URL(media);
    if (video.origin !== 'https://www.youtube.com' || video.pathname !== '/watch' ||
        !videoIdPattern.test(video.searchParams.get('v') || '')) {
      throw new Error('Abre la demo del servidor o un video de www.youtube.com/watch.');
    }
  }
  const saved = role === 'resume' || invite ? await savedRoom(media, code) : null;
  if (role === 'resume' && !saved) throw new Error('La sala guardada ya no está disponible.');
  if (saved) {
    role = 'host';
    code = saved.code;
  }
  await chrome.scripting.executeScript({ target: { tabId }, files: ['player.js'] });
  let selected = await chrome.tabs.sendMessage(tabId, { type: 'select_player' });
  for (let attempt = 0; invite && selected.error && attempt < 40; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 250));
    if (pendingInvites.get(tabId) !== invite) return;
    selected = await chrome.tabs.sendMessage(tabId, { type: 'select_player' });
  }
  if (selected.error) throw new Error(selected.error);
  if (invite && pendingInvites.get(tabId) !== invite) return;
  const session = { tabId, media, role, code, attempts: 0, participants: 0 };
  if (saved) {
    session.key = saved.key;
    session.resumePlayback = { position: saved.playback.position, paused: true };
    for (let attempt = 0; ; attempt++) {
      const restored = await chrome.tabs.sendMessage(tabId, {
        type: 'restore_seek', ...session.resumePlayback
      });
      if (restored?.ready) break;
      if (attempt >= 39) throw new Error('Espera a que cargue el video y vuelve a retomar la sala.');
      await new Promise(resolve => setTimeout(resolve, 250));
      if (invite && pendingInvites.get(tabId) !== invite) return;
    }
  }
  await chrome.tabs.sendMessage(tabId, { type: 'set_role', role });
  sessions.set(tabId, session);
  connect(session);
}

async function joinInvitation(tabId, invite) {
  if (invite.started) return;
  invite.started = true;
  try {
    await start(tabId, 'guest', invite.code, invite);
  } catch (error) {
    if (pendingInvites.get(tabId) === invite && !sessions.has(tabId)) {
      sessions.set(tabId, { tabId, media: invite.media, role: 'guest', error: error.message });
    }
  } finally {
    if (pendingInvites.get(tabId) === invite) pendingInvites.delete(tabId);
  }
}

async function openInvitation(tabId, rawUrl) {
  const tab = await chrome.tabs.get(tabId);
  if (tab.url !== rawUrl || sessions.has(tabId) || pendingInvites.has(tabId)) return;
  const url = new URL(rawUrl);
  if (url.origin + url.pathname !== demo || url.search) return;
  const params = new URLSearchParams(url.hash.slice(1));
  const code = params.get('daleplay');
  const video = params.get('v');
  if (!roomPattern.test(code || '') || (video !== null && !videoIdPattern.test(video))) return;
  const invite = { code, media: video ? 'https://www.youtube.com/watch?v=' + video : demo };
  if (params.get('sample') === 'sintel') invite.media = testVideo;
  pendingInvites.set(tabId, invite);
  if (invite.media === demo) return joinInvitation(tabId, invite);
  try {
    await chrome.tabs.update(tabId, { url: invite.media });
  } catch {
    pendingInvites.delete(tabId);
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message.type === 'stalled_seek' && sender.frameId === 0 && sender.tab) {
    const session = sessions.get(sender.tab.id);
    if (session?.connected && mediaIdentitySafe(sender.url) === session.media &&
        Number.isFinite(message.position) && message.position >= 0) {
      recoverSeek(session, message.position, message.paused).catch(() => {});
    }
    return;
  }
  if (message.type === 'invitation' && sender.frameId === 0 && sender.tab &&
      sender.origin === new URL(demo).origin) {
    openInvitation(sender.tab.id, message.url).then(() => respond({}), () => respond({}));
    return true;
  }
  if (message.type === 'playback' && sender.tab) {
    const session = sessions.get(sender.tab.id);
    if (session?.role === 'host' && session.connected && !session.recovery) {
      send(session, { type: 'playback', playback: message.playback });
    }
    return;
  }
  if (sender.url !== chrome.runtime.getURL('popup.html')) return;
  const tabId = message.tabId;
  const session = sessions.get(tabId);
  if (message.type === 'can_resume') {
    chrome.tabs.get(tabId).then(tab => savedRoom(mediaIdentity(tab.url)))
      .then(room => respond(Boolean(room))).catch(() => respond(false));
    return true;
  }
  if (message.type === 'status') {
    if (!session) respond(null);
    else {
      const { role, code, participants, connected, hostOnline, blocked, playerMissing, error } = session;
      respond({ role, code, participants, connected, hostOnline, blocked, playerMissing, error,
        saveFailed: session.saveFailed,
        invitation: invitationLink(session.media, code) });
    }
  }
  if (message.type === 'leave') {
    stop(tabId);
    respond({});
  }
  if (['create', 'join', 'resume'].includes(message.type)) {
    if (pendingInvites.has(tabId)) {
      respond({ error: 'Abriendo la invitación…' });
      return;
    }
    const role = { create: 'host', join: 'guest', resume: 'resume' }[message.type];
    start(tabId, role, message.code)
      .then(() => respond({})).catch(error => respond({ error: error.message }));
    return true;
  }
});

chrome.tabs.onRemoved.addListener(tabId => {
  pendingInvites.delete(tabId);
  stop(tabId);
});
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  const invite = pendingInvites.get(tabId);
  if (invite) {
    if (change.url && mediaIdentitySafe(change.url) !== invite.media) pendingInvites.delete(tabId);
    else if (change.status === 'complete' && mediaIdentitySafe(tab.url) === invite.media) {
      joinInvitation(tabId, invite);
    }
  }
  const session = sessions.get(tabId);
  if (!session) return;
  if (session.recovery && (!change.url || change.url === session.recovery.url)) {
    if (change.status === 'complete' && tab.url === session.recovery.url) restoreSeek(session);
    return;
  }
  if (change.status === 'loading' && !change.url) stop(tabId);
  if (!change.url) return;
  try {
    if (mediaIdentity(change.url) !== session.media) stop(tabId);
  } catch {
    stop(tabId);
  }
});

function mediaIdentitySafe(url) {
  try {
    return mediaIdentity(url);
  } catch {
    return null;
  }
}
