const byId = id => document.getElementById(id);
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
let current = null;
let busy = false;
let temporary = '';
let shown = '';
let requested = null;

function updateButtons() {
  byId('invite').disabled = busy || Boolean(current?.page && !byId('public').checked);
  if (!current?.connected || current.paused === requested?.paused || Date.now() >= requested?.until) requested = null;
  byId('control').disabled = busy || Boolean(requested);
}

function show(text) {
  if (text === shown) return;
  shown = text;
  byId('status').textContent = text;
}

function message(type, code) {
  return chrome.runtime.sendMessage({ tabId: tab.id, type, code });
}

async function refresh() {
  current = await message('status');
  byId('home').hidden = Boolean(current);
  byId('room').hidden = !current;
  if (!current) {
    const { waiting } = await message('waiting');
    byId('cancel').hidden = !waiting;
    byId('create').hidden = byId('join').hidden = waiting;
    if (waiting) {
      byId('resume').hidden = true;
      show('Invitación pendiente. Inicia el video y autoriza el reproductor si hace falta.');
      return;
    }
    byId('resume').hidden = !(await message('can_resume'));
    show(temporary || 'Conecta el reproductor de esta pestaña a una sala.');
    return;
  }
  byId('host-setting').hidden = current.role !== 'host' || !current.connected;
  byId('host-only').checked = Boolean(current.hostOnly);
  byId('role').textContent = current.role === 'host' ? 'Anfitrión' : 'Invitado';
  byId('control').hidden = !current.connected || current.paused == null ||
    (current.role === 'guest' && !current.shared) || current.ad;
  byId('control').textContent = current.paused ? 'Reproducir para todos' : 'Pausar para todos';
  byId('count').textContent = current.participants ? current.participants + ' en la sala' : '';
  byId('copy').hidden = !current.code || Boolean(current.error);
  if (byId('page').textContent !== (current.page || '')) byId('public').checked = false;
  byId('confirm').hidden = !current.page;
  byId('page').textContent = current.page || '';
  updateButtons();
  byId('invite').hidden = !current.invitation || Boolean(current.error);
  byId('manual').hidden = !current.manual;
  if (current.error) show(current.error);
  else if (!current.connected) show(current.code ? 'Reconectando…' : 'Conectando…');
  else if (current.role === 'guest' && current.hostOnline && !current.shared) show('Solo el anfitrión controla la reproducción.');
  else if (current.ad) show('Esperando a que termine el anuncio.');
  else if (current.playerMissing) show('El reproductor cambió. Sal y vuelve a unirte desde el video.');
  else if (current.blocked) show('Pulsa reproducir en esta pestaña para permitir la sincronización.');
  else if (current.saveFailed) show('No se pudo guardar la sala en este perfil.');
  else if (current.hostOnline === false) show('Esperando a que vuelva el anfitrión.');
  else show(temporary || (current.rtt == null ? 'Sala conectada.' : 'Sala conectada. Ida y vuelta al servidor en ' + current.rtt + ' ms.'));
}

async function act(type, code) {
  if (busy) return;
  busy = true;
  temporary = '';
  for (const button of document.querySelectorAll('button')) button.disabled = true;
  try {
    temporary = (await message(type, code))?.error || '';
    await refresh();
  } catch {
    show('No se pudo comunicar con DalePlay.');
  } finally {
    for (const button of document.querySelectorAll('button')) button.disabled = false;
    busy = false;
    updateButtons();
  }
}

byId('host-only').onchange = async event => {
  busy = true;
  try {
    const result = await chrome.runtime.sendMessage({
      tabId: tab.id, type: 'host_only', hostOnly: event.target.checked
    });
    temporary = result?.error || (event.target.checked ? 'Solo controla el anfitrión.' : 'Todos pueden controlar la reproducción.');
    await refresh();
  } finally {
    busy = false;
  }
};
byId('control').onclick = () => {
  requested = { paused: !current.paused, until: Date.now() + 3000 };
  act(requested.paused ? 'room_pause' : 'room_play');
};
byId('create').onclick = () => act('create');
byId('cancel').onclick = () => act('cancel_invite');
byId('resume').onclick = () => act('resume');
byId('leave').onclick = () => act('leave');
byId('join').onsubmit = event => {
  event.preventDefault();
  const code = byId('code').value.trim();
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(code)) {
    temporary = 'Pega el código completo de la invitación.';
    show(temporary);
    return;
  }
  act('join', code);
};
byId('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(current.code);
    temporary = 'Código copiado.';
  } catch {
    temporary = current.code;
  }
  show(temporary);
};

byId('invite').onclick = async () => {
  if (current.page && !byId('public').checked) return;
  let link = current.invitation;
  if (current.page && current.role === 'host') {
    const result = await chrome.runtime.sendMessage({ type: 'short_link', tabId: tab.id,
      page: current.page, code: current.code }).catch(() => null);
    if (result?.link) link = result.link;
  }
  try {
    await navigator.clipboard.writeText(link);
    temporary = 'Enlace copiado.';
  } catch {
    temporary = link;
  }
  show(temporary);
};

byId('public').onchange = refresh;

async function permissions() {
  byId('sites').replaceChildren();
  const home = chrome.runtime.getManifest().homepage_url;
  const destination = tab.url?.startsWith(home + '#s=') ? (await message('destination'))?.page :
    tab.url?.startsWith(home + '#daleplay=') &&
    new URLSearchParams(new URL(tab.url).hash.slice(1)).get('page');
  const allSites = { origins: ['https://*/*', 'http://*/*'] };
  if (await chrome.permissions.contains(allSites)) return;
  const all = byId('allow-all');
  all.hidden = false;
  all.onclick = async () => {
    if (!await chrome.permissions.request(allSites)) {
      show('Puedes seguir usando el permiso por sitio.');
      return;
    }
    all.hidden = true;
    byId('sites').replaceChildren();
    show('Acceso concedido a los reproductores de todos los sitios.');
    if (destination) await message('permit_invite');
  };
  const targets = destination ? [destination] : (await chrome.scripting.executeScript({
    target: { tabId: tab.id, allFrames: true },
    func: () => [...document.querySelectorAll('iframe[src]')].filter(frame => frame.clientWidth && frame.clientHeight)
      .map(frame => frame.src)
  })).flatMap(frame => frame.result || []);
  const origins = new Set();
  for (const target of targets) {
    try {
      const url = new URL(target);
      if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password &&
          url.origin !== new URL(tab.url).origin) origins.add(url.protocol + '//' + url.hostname + '/*');
    } catch {}
  }
  for (const origin of origins) {
    const permission = { origins: [origin] };
    if (await chrome.permissions.contains(permission)) continue;
    const button = document.createElement('button');
    button.textContent = (destination ? 'Abrir invitación en ' : 'Permitir reproductor de ') + origin;
    button.onclick = async () => {
      if (!await chrome.permissions.request(permission)) return;
      button.remove();
      if (destination) await message('permit_invite');
      else await permissions();
    };
    if (!all.hidden) byId('sites').append(button);
  }
}
permissions().catch(() => {});
const { manualInvite } = await chrome.storage.session.get('manualInvite');
if (manualInvite?.until > Date.now() && !tab.url?.startsWith(chrome.runtime.getManifest().homepage_url)) {
  byId('code').value = manualInvite.code;
  temporary = 'Invitación recibida. Pulsa Unirme si es el mismo video.';
} else if (manualInvite?.until <= Date.now()) await chrome.storage.session.remove('manualInvite');
await refresh();
setInterval(() => { if (!busy) refresh().catch(() => {}); }, 600);
