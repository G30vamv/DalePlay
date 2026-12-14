(() => {
  const invoke = window.__TAURI__?.core.invoke;
  if (!invoke) return;
  const get = id => document.getElementById(id);
  const key = 'daleplay.diagnostics.v1';
  const toggle = get('reports-on');
  const sites = ['youtube.com','disneyplus.com','max.com','hbomax.com','netflix.com','primevideo.com',
    'crunchyroll.com','serieskao.com','serieskao.tv','twitch.tv','vimeo.com'];
  const browsers = ['Chrome','Edge','Firefox','Brave','Chromium','Vivaldi','Opera'];
  let queue = [], recent = {}, busy = false, failures = 0, timer;
  const day = 86400000;
  function restore() {
    try {
      const saved = JSON.parse(localStorage.getItem(key));
      toggle.checked = saved?.enabled === true;
      queue = toggle.checked && Array.isArray(saved.queue) ? saved.queue.filter(item => item?.report && Date.now()-item.at < day).slice(-20) : [];
      recent = toggle.checked && saved.recent ? Object.fromEntries(Object.entries(saved.recent).filter(([,t]) => Date.now()-t < 300000)) : {};
    } catch { toggle.checked = false; queue = []; recent = {}; }
  }
  function save() {
    try {
      if (toggle.checked) localStorage.setItem(key, JSON.stringify({enabled:true,queue,recent}));
      else localStorage.removeItem(key);
      get('report-status').textContent = toggle.checked ? 'Pendientes de envío · ' + queue.length : 'Envío desactivado';
    } catch { get('report-status').textContent = 'No se pudo guardar la configuración en este equipo.'; }
  }
  async function flush() {
    if (busy || !toggle.checked) return;
    clearTimeout(timer);
    queue = queue.filter(item => item?.report && Date.now() - item.at < day);
    save();
    if (!queue.length) return;
    busy = true;
    const item = queue[0];
    try {
      await invoke('send_report',{report:item.report});
      queue = queue.filter(entry => entry !== item);
      failures = 0;
    } catch { failures = Math.min(7,failures+1); }
    finally {
      busy = false;
      save();
      if (queue.length && toggle.checked) timer = setTimeout(flush, failures ? 5000 * 2 ** failures : 1000);
    }
  }
  function record(error, drift = 0) {
    if (!toggle.checked || !session || !browserSource || !get('server').value.startsWith('wss:')) return;
    let domain = '';
    try { domain = new URL(browserSource.page).hostname; } catch {}
    const site = domain === 'daleplay-ny15.onrender.com' || media === 'https://daleplay-ny15.onrender.com/' ?
      'demo' : sites.find(s => domain === s || domain.endsWith('.' + s)) || 'other';
    const browser = browsers.includes(browserSource.browser) ? browserSource.browser : 'unknown';
    const tag = site + '/' + error;
    const at = Date.now();
    if (at - (recent[tag] || 0) < 300000) return;
    recent = Object.fromEntries(Object.entries(recent).filter(([,t]) => at - t < 300000));
    recent[tag] = at;
    const report = {id:crypto.randomUUID().replaceAll('-',''), version:'0.3.2',site,browser,error,
      drift_ms:Math.max(-600000,Math.min(600000,Math.round(drift * 1000))),
      rtt_ms:session.rtt ?? null};
    queue.push({at,report});
    queue = queue.slice(-20);
    save();
    if (!failures) flush();
  }
  window.syncDiagnostics = {record, enabled:() => toggle.checked};
  get('report-settings').hidden = false;
  get('report-settings').onclick = () => get('diagnostics').showModal();
  toggle.onchange = () => {
    if (!toggle.checked) { clearTimeout(timer); queue = []; recent = {}; failures = 0; }
    save();
    if (toggle.checked) flush();
  };
  window.addEventListener('online',flush);
  window.addEventListener('storage', event => {
    if (event.key === key && !event.newValue) { toggle.checked = false; toggle.onchange(); }
  });
  restore();
  save();
  if (toggle.checked) timer = setTimeout(flush,2000);
})();
