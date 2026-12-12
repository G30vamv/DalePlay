const { chromium } = require('playwright');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');

const origin = 'https://daleplay-ny15.onrender.com/';
const extension = path.resolve('target/extension-online');

async function check(context, worker, kind, code) {
  if (!/^[a-f0-9-]{36}$/.test(code || '')) {
    console.log(kind, 'sin invitación disponible');
    return false;
  }
  const page = await context.newPage();
  const video = kind === 'youtube';
  const suffix = video ? '&v=aqz-KE-bpKQ' : '';
  const link = origin + '#daleplay=' + code + suffix;
  let loads = 0;
  page.on('domcontentloaded', () => loads++);
  try {
    await page.goto(link, { waitUntil: 'commit', timeout: 30000 });
    const deadline = Date.now() + 55000;
    const steps = ['pausa37', 'avance37', 'avance60', 'pausa12'];
    let step = 0;
    let last = '';
    while (Date.now() < deadline) {
      const room = await worker.evaluate(code => {
        const session = [...sessions.values()].find(s => s.code === code);
        return { count: session?.participants, recovery: Boolean(session?.lastRecovery),
          blocked: session?.blocked, connected: session?.connected };
      }, code);
      const state = await page.evaluate(video => {
        const el = document.querySelector(video ? 'video' : 'audio');
        const error = document.querySelector('.ytp-error-content-wrap')?.innerText || '';
        return { t: el?.currentTime, paused: el?.paused, ready: el?.readyState,
          seeking: el?.seeking, ad: Boolean(document.querySelector('.ad-showing')),
          error: /sign in|bot|confirm|inicia sesión/i.test(error) ? 'verification' : error ? 'player' : '' };
      }, video).catch(() => ({}));
      const status = [room.count, state.ready, state.error, room.blocked, state.ad].join('/');
      if (last !== status) {
        console.log(kind, 'estado', status, 'cargas', loads);
        last = status;
      }
      if (room.connected && room.count === 2 && state.ready >= 2 && !state.seeking && !state.ad) {
        const { t, paused } = state;
        const matches = [paused && Math.abs(t - 37) < 0.4, !paused && t > 37.3 && t < 48,
          !paused && t > 61 && t < 75, paused && Math.abs(t - 12) < 0.4];
        if (matches[step]) {
          console.log(kind, steps[step], Date.now(), t.toFixed(3), 'recuperación', room.recovery);
          step++;
          if (step === steps.length) return true;
        }
      }
      await sleep(200);
    }
    console.log(kind, 'pendiente', steps[step], 'cargas', loads);
    return false;
  } finally {
    await page.close();
  }
}

async function main() {
  const codes = JSON.parse(process.env.DALEPLAY_INTEROP_ROOM);
  delete process.env.DALEPLAY_INTEROP_ROOM;
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true,
    args: ['--mute-audio', '--disable-gpu', '--disable-extensions-except=' + extension, '--load-extension=' + extension],
  });
  try {
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    for (const kind of ['demo', 'youtube']) {
      const passed = await check(context, worker, kind, codes[kind]).catch(error => {
        console.log(kind, error.name);
        return false;
      });
      console.log(kind, passed ? 'PASS' : 'FAIL');
      if (!passed) process.exitCode = 1;
    }
  } finally {
    await context.close();
  }
}

main().catch(error => { console.error(error.name); process.exitCode = 1; });
