(() => {
  if (globalThis.dalePlayPlayerInstalled) return;
  globalThis.dalePlayPlayerInstalled = true;

  let role = null;
  let player = null;
  let seekTimer;
  let lastGuestState = null;
  let remoteSeek = null;

  let lastContent = null;
  let inAd = false;
  let monitor;
  const advertising = () => location.hostname === 'www.youtube.com' &&
    Boolean(document.querySelector('#movie_player.ad-showing, #movie_player.ad-interrupting'));

  function score(el) {
    const { width, height } = el.getBoundingClientRect();
    return (!el.paused ? 1e9 : 0) + (!el.muted ? 1e7 : 0) + Math.min(width * height, 1e6);
  }

  function choose() {
    return [...document.querySelectorAll('video, audio')]
      .filter(el => (el.currentSrc || el.src || el.srcObject) && !el.ended)
      .sort((a, b) => score(b) - score(a))[0];
  }

  function checkPlayer() {
    if (!role) return;
    const changed = !player?.isConnected;
    if (changed) {
      player = choose();
      lastGuestState = null;
      clearTimeout(seekTimer);
    }
    if (changed || inAd !== advertising()) {
      inAd = advertising();
      if (role === 'host') publish({ target: player });
    }
  }

  function watchSeek(event) {
    if (event.target !== player || !role || advertising() || location.hostname !== 'www.youtube.com') return;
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
    if (!player || advertising()) return { position: lastContent?.position ?? 0, paused: true };
    return lastContent = { position: player.currentTime, paused: player.paused || player.ended || player.seeking || player.readyState < HTMLMediaElement.HAVE_FUTURE_DATA };
  }

  function publish(event) {
    if (role === 'guest' && event.target === player && event.type === 'seeked') {
      const local = remoteSeek === null || Math.abs(remoteSeek - player.currentTime) > .55;
      remoteSeek = null;
      if (local && lastGuestState && event.isTrusted && navigator.userActivation.isActive &&
          !inAd && !advertising() && !player.ended && Number.isFinite(player.duration)) {
        chrome.runtime.sendMessage({ type: 'seek', position: player.currentTime }).catch(() => {});
      }
    }
    if (role === 'guest' && event.target === player && lastGuestState &&
        (event.type === 'play' || event.type === 'pause') && event.isTrusted &&
        navigator.userActivation.isActive && !inAd && !advertising() && !player.ended &&
        !player.seeking && player.paused === (event.type === 'pause') &&
        player.paused !== lastGuestState.paused) {
      chrome.runtime.sendMessage({ type: 'set_paused', paused: player.paused }).catch(() => {});
    }
    if (role === 'host' && event.target === player) {
      chrome.runtime.sendMessage({ type: 'playback', playback: read() }).catch(() => {});
    }
  }

  for (const event of ['play', 'pause', 'seeking', 'seeked', 'ended', 'playing', 'waiting']) {
    document.addEventListener(event, publish, true);
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message.type === 'select_player') {
      clearInterval(monitor);
      player = choose();
      lastContent = null;
      role = null;
      respond(player ? { playback: read(), score: score(player) } : { error: 'No se encontró un reproductor en esta pestaña.' });
    }
    if (message.type === 'set_role') {
      clearTimeout(seekTimer);
      lastGuestState = null;
      remoteSeek = null;
      role = message.role;
      clearInterval(monitor);
      inAd = advertising();
      if (role) monitor = setInterval(() => {
        checkPlayer();
        if (role === 'host' && player && !inAd) read();
      }, 500);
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
    if (message.type === 'seek' && role === 'host') {
      if (player?.isConnected && !advertising() && !inAd && Number.isFinite(player.duration) &&
          Number.isFinite(message.position) && message.position >= 0 && message.position <= player.duration) {
        player.currentTime = message.position;
      }
      respond({});
    }
    if (message.type === 'set_paused' && role === 'host') {
      if (!player?.isConnected || advertising() || inAd) {
        respond({ unavailable: true });
      } else if (message.paused) {
        player.pause();
        respond({ playback: read() });
      } else {
        player.play().then(() => respond({ playback: read() }))
          .catch(() => respond({ blocked: true, playback: read() }));
        return true;
      }
    }
    if (message.type === 'read_player') {
      respond(player?.isConnected ? { playback: read() } : null);
    }
    if (message.type === 'apply_playback' && role === 'guest' && player?.isConnected) {
      if (advertising()) {
        lastGuestState = null;
        respond({ ad: true });
        return;
      }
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
        const sameSeek = player.seeking && previous && previous.paused === paused &&
          Math.abs(position - expected) < 0.55;
        if (!sameSeek && drift > (paused ? 0.12 : 0.55)) {
          remoteSeek = target;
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
