const contentKeys = ['id','v','video','video_id','episode','episodeId','season','track','item','movie','contentId','part','chapter'];

const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
function catalogPage(url) {
  if (url.username || url.password) return null;
  const disney = ['https://www.disneyplus.com', 'https://disneyplus.com'].includes(url.origin);
  if (!disney && !['https://play.hbomax.com', 'https://play.max.com'].includes(url.origin)) return null;
  const route = disney ? /^[/](?:[a-z]{2}(?:-(?:[a-z]{2}|[0-9]{3}))?[/])?(?:play|video|watch)[/]([^/]+)[/]?$/i
    : /^[/](?:video[/])?watch[/]([^/]+)(?:[/]([^/]+))?[/]?$/;
  const match = route.exec(url.pathname);
  if (!match) return null;
  if (!uuid.test(match[1]) || (match[2] && !uuid.test(match[2]))) return null;
  return url.origin + url.pathname.replace(/[/]$/, '');
}

function canonical(raw) {
  const url = new URL(raw);
  const catalog = catalogPage(url);
  if (catalog) return catalog;
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Abre una página multimedia.');
  if (url.origin + url.pathname === demo && !url.search) return demo;
  const clean = new URL(url.origin + url.pathname);
  const youtube = url.origin === 'https://www.youtube.com' && url.pathname === '/watch';
  for (const key of youtube ? ['v'] : contentKeys) {
    for (const value of url.searchParams.getAll(key)) clean.searchParams.append(key, value);
  }
  if (!youtube && url.hash.startsWith('#/')) clean.hash = url.hash;
  return clean.href;
}

async function wireIdentity(media) {
  if (media === demo || /^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}$/.test(media)) return media;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(media));
  return 'sha256:' + Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

// El anfitrión confirma la dirección exacta antes de copiarla.
function publicPage(raw) {
  const source = new URL(raw);
  if (source.protocol !== 'https:' || source.username || source.password) return null;
  const catalog = catalogPage(source);
  if (catalog) return catalog;
  const url = new URL(canonical(raw));
  const safeId = value => /^[a-zA-Z0-9._~-]{1,31}$/.test(value) || uuid.test(value);
  const segments = url.pathname.split('/');
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !/^[a-z0-9.-]+[.][a-z]{2,}$/.test(url.hostname) ||
      /[.](local|localhost|internal|home|lan)$/.test(url.hostname) ||
      url.hash || url.href.length > 2600 ||
      (source.search && !url.search && url.pathname === '/') ||
      segments.some(s => /^(account|login|auth|session|reset|private|token|invite)$/i.test(s)) ||
      !/^[/a-zA-Z0-9._~-]+$/.test(url.pathname) ||
      segments.some(s => /[a-zA-Z0-9_]{32,}/.test(s) ||
        (s.length >= 32 && !uuid.test(s) && !/^[a-z0-9]+(?:-[a-z0-9]+){2,}$/.test(s))) ||
      [...url.searchParams.values()].some(v => !safeId(v))) return null;
  return url.href;
}

function episodeURL(raw) {
  const url = new URL(raw);
  if (url.protocol !== 'http:') return publicPage(raw);
  if (url.port || url.username || url.password) return null;
  // Reuse the public URL filter without changing the actual scheme.
  url.protocol = 'https:';
  const clean = publicPage(url.href);
  return clean ? clean.replace(/^https:/,'http:') : null;
}

// Do not navigate automatically to a private or account-management route.
function episodePage(page) {
  if (typeof page !== 'string' || !page || page.length>2450) return false;
  try {
    const url = new URL(page);
    return episodeURL(page) === page && !/(^|\/)(logout|signout|delete|settings|payment|checkout|purchase|unsubscribe|admin|profile|oauth|authorize|redirect)([./_-]|$)/i.test(url.pathname);
  } catch { return false; }
}

const encode = bytes => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const decode = text => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
async function inviteKey(token) {
  const raw = decode(token);
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  const digest = await crypto.subtle.digest('SHA-256', raw);
  const id = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
  return { key, id };
}

// La clave de lectura solo viaja en el fragmento. El servidor guarda un destino cifrado por sala.
async function sealInvite(session) {
  const bytes = text => new TextEncoder().encode(text);
  const secret = await crypto.subtle.digest('SHA-256', bytes('invite-v1:' + session.key + ':' + session.code));
  const token = encode(new Uint8Array(secret, 0, 16));
  const { key, id } = await inviteKey(token);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = bytes(JSON.stringify({ code: session.code, page: session.page }));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain);
  return { token, id, data: encode([...iv, ...new Uint8Array(encrypted)]) };
}

async function resolveInvite(token, lookup) {
  if (!/^[\w-]{22}$/.test(token) || encode(decode(token)) !== token) throw Error();
  const { key, id } = await inviteKey(token);
  const data = lookup ? await lookup(id) : await new Promise((resolve, reject) => {
    const socket = new WebSocket(endpoint);
    const timeout = setTimeout(() => socket.close(), 15000);
    socket.onopen = () => socket.send(JSON.stringify({ type: 'resolve_invite', id }));
    socket.onmessage = event => {
      const reply = JSON.parse(event.data);
      if (reply.type === 'invitation' && reply.data) resolve(reply.data);
      socket.close();
    };
    socket.onclose = () => { clearTimeout(timeout); reject(Error()); };
  });
  const packet = decode(data);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: packet.slice(0, 12) }, key, packet.slice(12));
  const { code, page } = JSON.parse(new TextDecoder().decode(plain));
  if (!roomPattern.test(code) || !page || publicPage(page) !== page || page === demo) throw Error();
  return { code, page };
}

function toPlayer(session, message) {
  return chrome.tabs.sendMessage(session.tabId, message, session.documentId && !chrome.runtime.getURL('').startsWith('moz-extension:') ? { documentId: session.documentId } : { frameId: session.frameId });
}

async function selectPlayer(tabId) {
  const frames = await chrome.scripting.executeScript({
    target: { tabId, allFrames: true }, files: ['player.js']
  });
  const choices = await Promise.all(frames.map(async ({ documentId, frameId }) => {
    const result = await toPlayer({ tabId, documentId, frameId }, { type: 'select_player' }).catch(() => null);
    return result?.playback ? { ...result, documentId, frameId } : null;
  }));
  return choices.filter(Boolean).sort((a, b) => b.score - a.score)[0] ??
    { error: 'Reproduce el contenido y comprueba los permisos de los reproductores incrustados.' };
}
