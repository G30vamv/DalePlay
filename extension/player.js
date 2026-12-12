(() => {
  if (globalThis.dalePlayPlayerInstalled) return;
  globalThis.dalePlayPlayerInstalled = true;

  let role = null;
  let player = null;
  let seekTimer;
  let lastGuestState = null;

  function watchSeek(event) {
    if (event.target !== player || !role || location.hostname !== 'www.youtube.com') return;
    clearTimeout(seekTimer);
    if (event.type !== 'seeking') return;
    seekTimer = setTimeout(() => {
      if (role && player?.isConnected && player.seeking && player.readyState < 3 &&
          Number.isFinite(player.duration) && !document.querySelector('.ad-showing')) {
        chrome.runtime.sendMessage({ type: 'stalled_seek', position: player.currentTime,
          paused: player.paused }).catch(() => {});
      }
    }, 4500);
  }

  document.addEventListener('seeking', watchSeek, true);
  document.addEventListener('seeked', watchSeek, true);

  function read() {
    return { position: player.currentTime, paused: player.paused || player.ended || player.seeking || player.readyState < HTMLMediaElement.HAVE_FUTURE_DATA };
  }

  function publish(event) {
    if (role === 'host' && event.target === player) {
      chrome.runtime.sendMessage({ type: 'playback', playback: read() }).catch(() => {});
    }
  }

  for (const event of ['play', 'pause', 'seeking', 'seeked', 'ended', 'playing', 'waiting']) {
    document.addEventListener(event, publish, true);
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message.type === 'select_player') {
      const candidates = [...document.querySelectorAll('video, audio')]
        .filter(element => (element.currentSrc || element.srcObject) && !element.ended);
      player = candidates.find(element => !element.paused)
        ?? candidates.find(element => element.matches('video') && element.getBoundingClientRect().width > 0)
        ?? candidates[0];
      role = null;
      respond(player ? { playback: read() } : { error: 'No se encontró un reproductor en esta pestaña.' });
    }
    if (message.type === 'set_role') {
      clearTimeout(seekTimer);
      lastGuestState = null;
      role = message.role;
      respond(player && { playback: read() });
    }
    if (message.type === 'restore_seek' && player?.isConnected) {
      if (document.querySelector('.ad-showing') || player.readyState < 2) {
        respond({ ready: false });
        return;
      }
      if (message.paused) player.pause();
      else if (player.paused) player.play().catch(() => {});
      if (Math.abs(player.currentTime - message.position) > (message.paused ? 0.12 : 1)) {
        player.currentTime = message.position;
      }
      respond({ ready: true, playback: read() });
    }
    if (message.type === 'read_player') {
      respond(player?.isConnected ? { playback: read() } : null);
    }
    if (message.type === 'apply_playback' && role === 'guest' && player?.isConnected) {
      const { position, paused } = message.playback;
      const target = Math.min(position, Number.isFinite(player.duration) ? player.duration : position);
      try {
        const drift = Math.abs(player.currentTime - target);
        const now = performance.now();
        const previous = lastGuestState;
        lastGuestState = { position, paused, time: now };
        // Un estado periódico puede avanzar mientras el navegador sigue cargando el salto.
        const expected = previous && previous.position +
          (previous.paused ? 0 : (now - previous.time) / 1000);
        const sameSeek = player.seeking && previous && !paused &&
          Math.abs(position - expected) < 0.55;
        if (!sameSeek && drift > (paused ? 0.12 : 0.55)) {
          player.currentTime = target;
        }
        if (paused) {
          player.pause();
          respond({});
        } else if (player.paused) {
          player.play().then(() => respond({})).catch(() => respond({ blocked: true }));
          return true;
        } else {
          respond({});
        }
      } catch {
        respond({ blocked: true });
      }
    }
  });
})();
