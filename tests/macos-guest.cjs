const { chromium } = require('playwright');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');

const extension = path.resolve('target/extension-w3c');
const video = 'https://media.w3.org/2010/05/sintel/trailer.webm';

async function main() {
  const { w3c: code } = JSON.parse(process.env.DALEPLAY_INTEROP_ROOM);
  delete process.env.DALEPLAY_INTEROP_ROOM;
  if (!/^[a-f0-9-]{36}$/.test(code)) throw Error('Invitación inválida');
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true,
    args: ['--mute-audio', '--disable-gpu', '--disable-extensions-except=' + extension, '--load-extension=' + extension],
  });
  try {
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    const page = context.pages()[0];
    page.setDefaultTimeout(25000);
    await page.addInitScript(() => {
      document.addEventListener('loadedmetadata', event => {
        if (event.target.tagName === 'VIDEO') event.target.muted = true;
      }, true);
    });
    const link = await worker.evaluate(({ video, code }) => invitationLink(video, code), { video, code });
    await page.goto(link, { waitUntil: 'commit' });
    await page.waitForURL(video, { waitUntil: 'domcontentloaded' });
    const player = page.locator('video');
    await player.waitFor();
    await player.evaluate(v => { v.muted = true; });
    await page.waitForFunction(() => document.querySelector('video').readyState >= 2);
    console.log('W3C duración', await player.evaluate(v => v.duration));
    const phases = ['pausa 15', 'reproducción', 'salto 37', 'pausa 12'];
    let step = 0;
    const end = Date.now() + 45000;
    while (Date.now() < end) {
      const connected = await worker.evaluate(code => {
        const room = [...sessions.values()].find(s => s.code === code);
        return room?.connected && room.role === 'guest' && room.participants === 2 &&
          room.socket.url === 'wss://daleplay-ny15.onrender.com/room';
      }, code);
      const { t, paused, ready } = await player.evaluate(v => ({
        t: v.currentTime, paused: v.paused, ready: !v.seeking && v.readyState >= 2,
      }));
      const matches = [paused && Math.abs(t - 15) < 0.3, !paused && t > 15.4 && t < 24,
        !paused && t > 38 && t < 46, paused && Math.abs(t - 12) < 0.3];
      if (ready && connected && matches[step]) {
        console.log('W3C', phases[step], t.toFixed(3));
        if (++step === phases.length) {
          console.log('W3C PASS');
          return;
        }
      }
      await sleep(150);
    }
    console.log('W3C pendiente', phases[step]);
    process.exitCode = 1;
  } finally {
    await context.close();
  }
}
main().catch(error => { console.error('W3C', error.name); process.exitCode = 1; });
