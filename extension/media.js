const contentKeys = ['id','v','video','video_id','episode','episodeId','season','track','item','movie','contentId','part','chapter'];

// Los identificadores de catálogo de Max son UUID. Nunca se incluyen sus parámetros de sesión.
function maxPage(url) {
  if (!['https://play.hbomax.com', 'https://play.max.com'].includes(url.origin) ||
      url.username || url.password) return null;
  const match = /^[/](?:video[/])?watch[/]([^/]+)(?:[/]([^/]+))?[/]?$/.exec(url.pathname);
  if (!match) return null;
  const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  if (!uuid.test(match[1]) || (match[2] && !uuid.test(match[2]))) return null;
  return url.origin + url.pathname.replace(/[/]$/, '');
}

function canonical(raw) {
  const url = new URL(raw);
  const max = maxPage(url);
  if (max) return max;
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
  const url = new URL(raw);
  const max = maxPage(url);
  if (max) return max;
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !/^[a-z0-9.-]+[.][a-z]{2,}$/.test(url.hostname) ||
      /[.](local|localhost|internal|home|lan)$/.test(url.hostname) ||
      url.hash || url.href !== canonical(raw) || raw.length > 512 ||
      !/^[/a-zA-Z0-9._~-]+$/.test(url.pathname) ||
      /[a-zA-Z0-9_-]{32,}/.test(url.pathname) ||
      [...url.searchParams.values()].some(v => !/^[a-zA-Z0-9_-]{1,31}$/.test(v))) return null;
  return url.href;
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
