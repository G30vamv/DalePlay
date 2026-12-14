(() => {
  const player = globalThis.dalePlayCandidate;
  delete globalThis.dalePlayCandidate;
  if (!player?.isConnected) return false;
  const port = chrome.runtime.connect({ name: 'player-v1' });
  let stopped = false, blocked = false, timer;
  let resumeAfterSeek = false, applyingSeek = false;
  let ack = 0, sample = 0, localSeek = 0, localToggle = 0;
  let remoteSeek = false, remoteToggle = null;
  const advertising = () => location.hostname === 'www.youtube.com' &&
    Boolean(document.querySelector('#movie_player.ad-showing, #movie_player.ad-interrupting'));
  let lastContent, deferred;
  function onSeek() {
    if (advertising()) return;
    if (!remoteSeek && navigator.userActivation.isActive) localSeek++;
  }
  function onToggle(event) {
    if (advertising()) return;
    if (event.type === remoteToggle) {
      remoteToggle = null;
      return;
    }
    if (!applyingSeek && !player.seeking && !remoteSeek && !player.ended && navigator.userActivation.isActive) localToggle++;
  }
  function cancelResume() { resumeAfterSeek = false; }
  function play() {
    remoteToggle = 'play';
    player.play().catch(() => { blocked = true; remoteToggle = null; });
  }
  function finishSeek() {
    if (!advertising() && resumeAfterSeek && player.paused && !player.ended && player.isConnected) play();
    cancelResume();
    remoteSeek = false;
    applyingSeek = true;
    setTimeout(() => { applyingSeek = false; }, 150);
  }
  const initialSource = player.currentSrc;
  function sourceChanged() {
    if (!stopped && !advertising() && player.currentSrc && player.currentSrc !== initialSource) close();
  }
  player.addEventListener('loadedmetadata', sourceChanged);
  player.addEventListener('seeking', onSeek);
  player.addEventListener('play', onToggle);
  player.addEventListener('pause', onToggle);
  player.addEventListener('seeked', finishSeek);
  document.addEventListener('pointerdown', cancelResume, true);
  document.addEventListener('keydown', cancelResume, true);
  function stop() {
    stopped = true;
    clearTimeout(timer);
    player.removeEventListener('loadedmetadata', sourceChanged);
    player.removeEventListener('seeking', onSeek);
    player.removeEventListener('play', onToggle);
    player.removeEventListener('pause', onToggle);
    player.removeEventListener('seeked', finishSeek);
    document.removeEventListener('pointerdown', cancelResume, true);
    document.removeEventListener('keydown', cancelResume, true);
    window.removeEventListener('pagehide', close);
  }
  function close() {
    stop();
    port.disconnect();
  }
  function report() {
    if (stopped) return;
    if (!player.isConnected || player.error) return close();
    if (advertising()) {
      if (!lastContent) return close();
      port.postMessage({...lastContent, sample:++sample, paused:true, seeking:false, ad:true});
      return;
    }
    if (!player.paused) blocked = false;
    lastContent = { v: 1, paused: player.paused && !(player.seeking && resumeAfterSeek),
      position: player.currentTime, blocked, seeking: Boolean(player.seeking), ended: player.ended === true,
      duration: Number.isFinite(player.duration) ? player.duration : null,
      sample: ++sample, ack, localSeek, localToggle };
    port.postMessage(lastContent);
  }
  window.addEventListener('pagehide', close);
  port.onDisconnect.addListener(stop);
  port.onMessage.addListener(command => {
    if (stopped || command.v !== 1) return close();
    if (command.action === 'detach') return close();
    if (advertising()) {
      if (command.action !== 'idle') deferred = command;
      timer = setTimeout(report, 200);
      return;
    }
    if (deferred) { command = deferred; deferred = null; }
    if (command.id) ack = command.id;
    if (command.action === 'sync') {
      if (Number.isFinite(command.position) && command.position >= 0 &&
          command.position <= player.duration && Math.abs(player.currentTime - command.position) > .01) {
        remoteSeek = true;
        resumeAfterSeek = !(command.paused ?? player.paused);
        player.currentTime = command.position;
      }
      command.action = command.paused == null ? 'idle' : command.paused ? 'pause' : 'play';
    }
    switch (command.action) {
      case 'play':
        resumeAfterSeek = player.seeking;
        if (player.paused) play();
        break;
      case 'pause':
        cancelResume();
        if (!player.paused) { remoteToggle = 'pause'; player.pause(); }
        break;
      case 'seek':
        if (Number.isFinite(command.position) && command.position >= 0 &&
            command.position <= player.duration && Math.abs(player.currentTime - command.position) > .01) {
          resumeAfterSeek = resumeAfterSeek || !player.paused;
          remoteSeek = true;
          player.currentTime = command.position;
        }
        break;
      case 'idle': break;
      default: return close();
    }
    timer = setTimeout(report, 100);
  });
  report();
  return true;
})();
