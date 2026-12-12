if (typeof importScripts === 'function') importScripts('media.js');
const demo = chrome.runtime.getManifest().homepage_url;
const online = demo.startsWith('https://');
const endpoint = new URL('/room', demo);
endpoint.protocol = online ? 'wss:' : 'ws:';
const sessions = new Map();
const pendingInvites = new Map();
const retention = 24 * 60 * 60 * 1000;
const storageReady = chrome.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' }) ?? Promise.resolve();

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
  const { wire: media, key, code, hostOnly } = session;
  const updated = Date.now();
  if (session.saved?.paused === playback.paused &&
      Math.abs(session.saved.position - playback.position) < 0.01 &&
      updated - session.savedAt < 60000) return;
  session.saved = playback;
  session.savedAt = updated;
  storageReady.then(() => chrome.storage.local.set({
    ['room:' + code]: { media, code, key, playback, hostOnly, updated, server: demo }
  })).then(() => { session.saveFailed = false; }).catch(() => {
    session.saved = null;
    session.saveFailed = true;
  });
}

const videoIdPattern = /^[A-Za-z0-9_-]{11}$/;
const roomPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function invitationLink(media, code, page) {
  if (!code) return null;
  const url = new URL(media);
  const params = new URLSearchParams({ daleplay: code });
  if (media !== demo) {
    const video = url.searchParams.get('v');
    if (url.origin !== 'https://www.youtube.com' || url.pathname !== '/watch' ||
        !videoIdPattern.test(video || '')) {
      if (!page || page !== media) return null;
      params.set('page', page);
    } else params.set('v', video);
  }
  return demo + '#' + params;
}

const mediaIdentity = canonical;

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
  toPlayer(session, { type: 'set_role', role: null }).catch(() => {});
}

function send(session, data) {
  if (session.socket?.readyState === WebSocket.OPEN) session.socket.send(JSON.stringify(data));
}

async function reattach(session) {
  if (session.rebinding || session.recovery || !session.connected) return;
  const { tabId } = session;
  session.rebinding = true;
  try {
    const tab = await chrome.tabs.get(tabId);
    if (sessions.get(tabId) !== session || mediaIdentitySafe(tab.url) !== session.media) return;
    const selected = await selectPlayer(tabId);
    if (selected.error || sessions.get(tabId) !== session || session.recovery) return;
    Object.assign(session, { documentId: selected.documentId, frameId: selected.frameId });
    const result = await toPlayer(session, { type: 'set_role', role: session.role });
    if (!result?.playback) return;
    session.playerMissing = false;
    if (session.role === 'host') send(session, { type: 'playback', playback: result.playback });
  } finally {
    session.rebinding = false;
  }
}

function connect(session) {
  const { tabId } = session;
  const socket = new WebSocket(endpoint);
  session.socket = socket;

  socket.onopen = async () => {
    const playback = session.resumePlayback ?? (session.role === 'host'
      ? (session.recovery ? { position: session.recovery.position, paused: true } :
        (await toPlayer(session, { type: 'read_player' }).catch(() => null))?.playback)
      : undefined);
    if (sessions.get(tabId) !== session || session.socket !== socket) return;
    if (session.role === 'host' && !playback) {
      session.error = 'El reproductor se cerró. Sal de la sala y vuelve a crearla.';
      socket.close();
      return;
    }
    const type = session.role === 'guest' ? 'join' : session.key ? 'resume' : 'create';
    send(session, { type, code: session.code, media: session.wire, key: session.key, playback });
    session.lastSeen = Date.now();
    function probe() {
      if (Date.now() - session.lastSeen > 35000) return socket.close();
      session.probeAt = performance.now();
      session.nonce = crypto.getRandomValues(new Uint32Array(1))[0];
      send(session, { type: 'probe', nonce: session.nonce });
    }
    probe();
    session.heartbeat = setInterval(probe, 15000);
  };

  socket.onmessage = async ({ data }) => {
    if (sessions.get(tabId) !== session || session.socket !== socket) return;
    session.lastSeen = Date.now();
    const message = JSON.parse(data);
    if (message.type === 'pong' && message.nonce === session.nonce) {
      session.rtt = Math.round(performance.now() - session.probeAt);
      return;
    }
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
      session.shared = false;
      if (session.role === 'host') send(session, { type: 'set_controls', shared: !session.hostOnly });
      session.attempts = 0;
    }
    if (message.type === 'seek' && session.role === 'host' && !session.hostOnly && !session.recovery) {
      await toPlayer(session, { type: 'seek', position: message.position }).catch(() => {});
    }
    if (message.type === 'set_paused' && session.role === 'host' && !session.hostOnly && !session.recovery) {
      const result = await toPlayer(session, { type: 'set_paused', paused: message.paused }).catch(() => null);
      if (sessions.get(tabId) !== session || session.socket !== socket || session.recovery) return;
      session.blocked = Boolean(result?.blocked);
      if (result?.playback) send(session, { type: 'playback', playback: result.playback });
    }
    if (message.type === 'state') {
      session.shared = Boolean(message.shared_controls && message.host_online);
      session.paused = message.playback.paused;
      session.participants = message.participants;
      session.hostOnline = message.host_online;
      if (session.recovery) return;
      if (session.role === 'host') remember(session, message.playback);
      if (session.role === 'guest') {
        const playback = { ...message.playback };
        if (!playback.paused && session.rtt < 1000) playback.position += session.rtt / 2000;
        const result = await toPlayer(session, {
          type: 'apply_playback', playback
        }).catch(() => null);
        session.ad = Boolean(result?.ad);
        session.blocked = Boolean(result?.blocked);
        session.playerMissing = !result;
        if (!result) reattach(session).catch(() => {});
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
  session.recoveries = (session.recoveries || 0) + 1;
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
    while (sessions.get(tabId) === session && session.recovery === recovery) {
      const selected = await selectPlayer(tabId);
      if (!selected?.error) {
        Object.assign(session, { documentId: selected.documentId, frameId: selected.frameId });
        const restored = await toPlayer(session, { type: 'restore_seek',
          position: recovery.position, paused: recovery.paused });
        if (restored?.ready) {
          const result = await toPlayer(session, { type: 'set_role', role: session.role });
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
  if (invite && media !== invite.media) throw new Error('Cambió el destino.');
  const wire = await wireIdentity(media);
  const saved = role === 'resume' || invite ? await savedRoom(wire, code) : null;
  if (role === 'resume' && !saved) throw new Error('La sala guardada ya no está disponible.');
  if (saved) {
    role = 'host';
    code = saved.code;
  }
  const session = { tabId, media, wire, hostOnly: false, page: publicPage(tab.url), role, code, attempts: 0, participants: 0 };
  for (let attempt = 0; ; attempt++) {
    if (invite && pendingInvites.get(tabId) !== invite) return;
    const current = await chrome.tabs.get(tabId);
    if (mediaIdentitySafe(current.url) !== media) throw new Error('Cambió el contenido.');
    const selected = await selectPlayer(tabId).catch(error => {
      if (!invite) throw error;
      return { error: 'El documento cambió durante la invitación.' };
    });
    if (!selected.error) {
      Object.assign(session, { documentId: selected.documentId, frameId: selected.frameId });
      if (saved) break;
      // El documento puede cambiar entre la inyección y la asignación del rol.
      const assigned = await toPlayer(session, { type: 'set_role', role }).catch(() => null);
      if (assigned?.playback) break;
    }
    if (!invite || attempt >= 40) throw new Error(selected.error || 'Vuelve a abrir la invitación.');
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  if (saved) {
    session.hostOnly = Boolean(saved.hostOnly);
    session.key = saved.key;
    session.resumePlayback = { position: saved.playback.position, paused: true };
    for (let attempt = 0; ; attempt++) {
      const restored = await toPlayer(session, {
        type: 'restore_seek', ...session.resumePlayback
      });
      if (restored?.ready) break;
      if (attempt >= 39) throw new Error('Espera a que cargue el video y vuelve a retomar la sala.');
      await new Promise(resolve => setTimeout(resolve, 250));
      if (invite && pendingInvites.get(tabId) !== invite) return;
    }
    await toPlayer(session, { type: 'set_role', role });
  }
  if (invite && pendingInvites.get(tabId) !== invite) {
    await toPlayer(session, { type: 'set_role', role: null }).catch(() => {});
    return;
  }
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
  const page = params.get('page');
  if (page !== null) {
    if (video !== null || !page || publicPage(page) !== page || page === demo) return;
    const origin = new URL(page).origin + '/*';
    if (!await chrome.permissions.contains({ origins: [origin] })) return { origin };
  }
  const invite = { code, media: page || (video ? 'https://www.youtube.com/watch?v=' + video : demo) };
  pendingInvites.set(tabId, invite);
  if (!video && !page) {
    await joinInvitation(tabId, invite);
    return { accepted: Boolean(sessions.get(tabId)?.socket) };
  }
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
      (sender.origin ?? new URL(sender.url).origin) === new URL(demo).origin) {
    openInvitation(sender.tab.id, message.url).then(result => respond(result || {}), () => respond({}));
    return true;
  }
  if (['set_paused', 'seek'].includes(message.type) && sender.tab) {
    const session = sessions.get(sender.tab.id);
    if (session?.role === 'guest' && session.shared && session.connected && !session.recovery &&
        sender.frameId === session.frameId && (!session.documentId || sender.documentId === session.documentId) &&
        !session.ad) {
      if (message.type === 'seek' && Number.isFinite(message.position)) {
        send(session, { type: 'seek', position: message.position });
      } else if (message.type === 'set_paused' && typeof message.paused === 'boolean') {
        send(session, { type: 'set_paused', paused: message.paused });
      }
    }
    return;
  }
  if (message.type === 'playback' && sender.tab) {
    const session = sessions.get(sender.tab.id);
    if (session?.role === 'host' && sender.frameId === session.frameId &&
        (!session.documentId || sender.documentId === session.documentId) && session.connected && !session.recovery) {
      if (!message.playback.paused) session.blocked = false;
      send(session, { type: 'playback', playback: message.playback });
    }
    return;
  }
  if (sender.url !== chrome.runtime.getURL('popup.html')) return;
  const tabId = message.tabId;
  const session = sessions.get(tabId);
  if (message.type === 'host_only') {
    if (session?.role !== 'host' || !session.connected || typeof message.hostOnly !== 'boolean') {
      respond({ error: 'Solo el anfitrión puede cambiar el control.' });
      return;
    }
    session.hostOnly = message.hostOnly;
    send(session, { type: 'set_controls', shared: !session.hostOnly });
    session.savedAt = 0;
    remember(session, session.saved);
    respond({});
    return;
  }
  if (message.type === 'room_play' || message.type === 'room_pause') {
    if (session?.role === 'guest' && session.shared && session.connected && !session.recovery) {
      send(session, { type: 'set_paused', paused: message.type === 'room_pause' });
      respond({});
    } else respond({ error: 'El control compartido no está disponible.' });
    return;
  }
  if (message.type === 'permit_invite') {
    chrome.tabs.get(tabId).then(tab => openInvitation(tabId, tab.url))
      .then(result => respond(result || {}), () => respond({}));
    return true;
  }
  if (message.type === 'can_resume') {
    chrome.tabs.get(tabId).then(async tab => savedRoom(await wireIdentity(mediaIdentity(tab.url))))
      .then(room => respond(Boolean(room))).catch(() => respond(false));
    return true;
  }
  if (message.type === 'status') {
    if (!session) respond(null);
    else {
      const { role, code, participants, connected, hostOnline, blocked, playerMissing, error } = session;
      respond({ role, code, participants, connected, hostOnline, blocked, playerMissing, error,
        hostOnly: session.hostOnly, shared: session.shared, paused: session.paused, ad: session.ad, rtt: session.rtt, saveFailed: session.saveFailed,
        page: session.media !== demo && !invitationLink(session.media, code) ? session.page : null,
        invitation: invitationLink(session.media, code, session.page) });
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
  if (change.status === 'complete' && !session.error) {
    if (mediaIdentitySafe(tab.url) !== session.media) return stop(tabId);
    toPlayer(session, { type: 'read_player' }).then(result => {
      if (!result) return reattach(session);
    }, () => reattach(session)).catch(() => {});
  }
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
