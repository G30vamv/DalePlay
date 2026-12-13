(() => {
  if (globalThis.dalePlayPlayerInstalled) return;
  globalThis.dalePlayPlayerInstalled = true;

  let role = null;
  let player = null;
  let seekTimer;
  let lastGuestState = null;
  let remoteSeek = null;
  let pendingSeek = null;
  let lastReport = null;
  let pauseTimer;
  let gesture = 0;
  for (const type of ['pointerdown', 'keydown']) {
    document.addEventListener(type, event => { if (event.isTrusted) gesture++; }, true);
  }

  function resetSync() {
    clearTimeout(seekTimer);
    clearTimeout(pauseTimer);
    remoteSeek = pendingSeek = lastGuestState = lastReport = null;
  }

  let lastContent = null;
  let inAd = false;
  let monitor;
  const advertising = () => location.hostname === 'www.youtube.com' &&
    Boolean(document.querySelector('#movie_player.ad-showing, #movie_player.ad-interrupting'));

  function score(el) {
    const { width, height } = el.getBoundingClientRect();
    const mainVideo = el.tagName === 'VIDEO' && width >= 200 && height >= 100 && el.duration > 120;
    return (mainVideo ? 2e9 : 0) + (!el.paused ? 1e9 : 0) + (!el.muted ? 1e7 : 0) + Math.min(width * height, 1e6);
  }

  function usable(el) {
    if (!el || el.ended || el.error || !el.readyState || !(el.currentSrc || el.src || el.srcObject)) return false;
    if (el.tagName !== 'VIDEO') return true;
    const box = el.getBoundingClientRect();
    if (!box.width || !box.height || !innerWidth || !innerHeight) return false;
    // Un clip breve superpuesto a un reproductor incrustado no debe tomar el control de la sala.
    if (el.duration <= 90 && [...document.querySelectorAll('iframe[src]')].some(frame => {
      const rect = frame.getBoundingClientRect();
      return rect.width >= box.width * .8 && rect.height >= box.height * .8 &&
        Math.abs(rect.left - box.left) < box.width * .2 && Math.abs(rect.top - box.top) < box.height * .2;
    })) return false;
    return true;
  }

  function choose() {
    return [...document.querySelectorAll('video, audio')]
      .filter(usable)
      .sort((a, b) => score(b) - score(a))[0];
  }

  function checkPlayer() {
    if (!role) return;
    const changed = !player?.isConnected;
    if (changed) {
      player = choose();
      resetSync();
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
    return lastContent = { position: player.currentTime, paused: player.paused || player.ended };
  }

  function report(force) {
    const playback = read();
    const now = performance.now();
    if (!force && lastReport && lastReport.paused === playback.paused) {
      const expected = lastReport.position + (playback.paused ? 0 : (now - lastReport.time) / 1000);
      if (Math.abs(playback.position - expected) < .45) return;
    }
    lastReport = { ...playback, time: now };
    chrome.runtime.sendMessage({ type: 'playback', playback }).catch(() => {});
  }

  function publish(event) {
    if (!role || event.target !== player) return;
    if (event.type === 'seeking') {
      clearTimeout(pauseTimer);
      if (role === 'host' && !remoteSeek && player && !advertising()) {
        remoteSeek = { gesture, paused: player.paused };
      }
    }
    if (event.type === 'seeked' && remoteSeek) {
      // El sitio puede redondear el destino o pausar al cargar. No devolver el salto.
      const resume = remoteSeek.gesture === gesture && !remoteSeek.paused;
      remoteSeek = null;
      if (resume && player.paused && !player.ended && !advertising()) player.play().catch(() => {});
      if (role === 'guest') return;
    }
    if (role === 'host') {
      if (remoteSeek && remoteSeek.gesture === gesture && player.paused && !remoteSeek.paused) return;
      if (event.type !== 'waiting') report(true);
      return;
    }
    if (event.type === 'seeking' && lastGuestState && remoteSeek?.gesture !== gesture) lastGuestState.localChange = true;
    if (!lastGuestState || !event.isTrusted || !navigator.userActivation.isActive ||
        inAd || advertising() || player.ended) return;
    if (event.type === 'seeking' && Number.isFinite(player.duration)) {
      if (remoteSeek?.gesture === gesture) return;
      remoteSeek = null;
      pendingSeek = { position: player.currentTime, time: performance.now() };
      chrome.runtime.sendMessage({ type: 'seek', position: pendingSeek.position }).catch(() => {});
    }
    if (event.type === 'play' || event.type === 'pause') {
      clearTimeout(pauseTimer);
      const paused = event.type === 'pause';
      if (player.seeking || remoteSeek || player.paused !== paused || paused === lastGuestState.paused) return;
      const request = () => {
        if (role === 'guest' && lastGuestState && paused !== lastGuestState.paused &&
            player.paused === paused && !player.seeking && !advertising()) {
          chrome.runtime.sendMessage({ type: 'set_paused', paused }).catch(() => {});
        }
      };
      if (paused) pauseTimer = setTimeout(request, 100);
      else request();
    }
  }

  for (const event of ['play', 'pause', 'seeking', 'seeked', 'ended', 'playing', 'waiting']) {
    document.addEventListener(event, publish, true);
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message.type === 'select_player') {
      resetSync();
      clearInterval(monitor);
      player = choose();
      lastContent = null;
      role = null;
      respond(player ? { playback: read(), score: score(player) } : { error: 'No se encontró un reproductor en esta pestaña.' });
    }
    if (message.type === 'set_role') {
      resetSync();
      role = message.role;
      clearInterval(monitor);
      inAd = advertising();
      if (role) monitor = setInterval(() => {
        checkPlayer();
        if (role === 'host' && player && !inAd && !player.seeking) report(false);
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
        remoteSeek = { gesture, paused: remoteSeek?.paused ?? player.paused };
        player.currentTime = message.position;
      }
      respond({});
    }
    if (message.type === 'set_paused' && role === 'host') {
      if (remoteSeek) remoteSeek.paused = message.paused;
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
        resetSync();
        respond({ ad: true });
        return;
      }
      const { position, paused } = message.playback;
      const target = Math.min(position, Number.isFinite(player.duration) ? player.duration : position);
      try {
        const drift = Math.abs(player.currentTime - target);
        const now = performance.now();
        if (pendingSeek && message.shared && now - pendingSeek.time < 1500 &&
            Math.abs(position - pendingSeek.position) > 1.5) {
          respond({});
          return;
        }
        pendingSeek = null;
        const previous = lastGuestState;
        lastGuestState = { position, paused, time: now };
        if (remoteSeek) remoteSeek.paused = paused;
        // Un estado periódico puede avanzar mientras el navegador sigue cargando el salto.
        const expected = previous && previous.position +
          (previous.paused ? 0 : (now - previous.time) / 1000);
        const sameSeek = player.seeking && previous && previous.paused === paused &&
          Math.abs(position - expected) < 0.55;
        const held = paused && previous?.paused && Math.abs(previous.position - position) < .01 &&
          player.paused && !previous.localChange;
        if (!sameSeek && !held && drift > (paused ? 0.12 : 0.55)) {
          remoteSeek = { gesture, paused };
          player.currentTime = target;
        }
        if (paused) {
          if (!player.paused) player.pause();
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
