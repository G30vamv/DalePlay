code => {
  const episodes = code.startsWith('local:');
  if (episodes) code=code.slice(6);
  const get = id => document.getElementById(id);
  const report = result => window.__TAURI__.core.invoke('connector_checked', { result });
  Object.defineProperty(navigator,'clipboard',{value:{writeText: async () => {}}});
  let sentLink = false;
  if (window.browserRoom && get('preview')) report('ready');
  let started = false, joined = false, locked = false, dropped = false, rejoined = false;
  document.getElementById('preview').addEventListener('snapshot', ({ detail }) => {
    if (!started && !get('create').disabled) {
      started = true;
      if (episodes) get('server').selectedIndex=1;
      get('code').value = code;
      get(code ? 'join' : 'create').click();
    }
    if (!joined && get('share').value) {
      joined = true;
      report(get('share').value);
      if (!code && get('server').selectedIndex === 0) {
        get('public-page').click();
        get('copy-link').click();
      }
    }
    if (!sentLink && get('room-link').value.includes('#s=')) {
      sentLink = true;
      report('link-' + get('room-link').value.split('#s=')[1]);
    }
    if (!joined || !session) return;
    if (episodes) {
      if (!code && !locked && Math.abs(detail.position-44)<.1) {
        locked=true;
        get('host-only').click();
      }
      if (code && !session.shared && get('status').textContent.includes('Solo controla') && !locked) {
        locked=true;
        report('locked');
      }
      return;
    }
    if (get('server').selectedIndex === 0) return;
    if (!code && !locked && detail.paused && Math.abs(detail.position - 37) < .2) {
      locked = true;
      get('host-only').click();
      setTimeout(() => get('host-only').click(), 1000);
    }
    if (!code && !dropped && detail.paused && Math.abs(detail.position - 51) < .2) {
      dropped = true;
      session.socket.close();
    }
    if (code && !session.shared && get('status').textContent.includes('Solo controla') && !locked) {
      locked = true;
      report('locked');
    }
    if (code && locked && session.shared && !rejoined) {
      rejoined = true;
      report('unlocked');
    }
    if (code && rejoined && get('status').textContent.includes('Esperando') && !dropped) {
      dropped = true;
      report('offline');
    }
    if (code && dropped && session.shared) {
      dropped = false;
      report('resumed');
    }
  });
}
