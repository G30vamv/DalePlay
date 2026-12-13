(() => {
  if (location.hostname === 'www.youtube.com' && document.querySelector('#movie_player.ad-showing, #movie_player.ad-interrupting')) return 0;
  let best = 0;
  delete globalThis.dalePlayCandidate;
  for (const el of document.querySelectorAll('video,audio')) {
    if (!el.readyState || el.ended || el.error || !innerWidth || !innerHeight) continue;
    const box = el.getBoundingClientRect();
    const video = el.tagName === 'VIDEO';
    if (video && (!box.width || !box.height || getComputedStyle(el).visibility === 'hidden')) continue;
    if (video && el.duration <= 90 && [...document.querySelectorAll('iframe[src]')].some(frame => {
      const r = frame.getBoundingClientRect();
      return r.width >= .8 * box.width && r.height >= .8 * box.height &&
        Math.abs(r.left - box.left) < .2 * box.width && Math.abs(r.top - box.top) < .2 * box.height;
    })) continue;
    const score = 1 + (video && box.width >= 200 && box.height >= 100 && el.duration > 120 ? 2e9 : 0)
      + (el.paused ? 0 : 1e9) + (el.muted ? 0 : 1e7) + Math.min(1e6, box.width * box.height);
    if (score > best) {
      best = score;
      globalThis.dalePlayCandidate = el;
    }
  }
  setTimeout(() => { delete globalThis.dalePlayCandidate; }, 5000);
  return best;
})();
