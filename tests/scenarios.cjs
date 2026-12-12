const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { setTimeout: sleep } = require('node:timers/promises');

module.exports = ({ root, url, openProfile, waitText, waitPlayback, command, setExtension }) => {
  async function profiles(directory, origins) {
    const copy = path.join(directory, 'extension');
    await fs.cp(path.join(root, process.env.DALEPLAY_ONLINE ? 'target/extension-online' : 'extension'), copy, { recursive: true });
    await fs.cp(path.join(root, 'desktop/ui'), path.join(copy, 'ui'), { recursive: true });
    const file = path.join(copy, 'manifest.json');
    const manifest = JSON.parse(await fs.readFile(file));
    manifest.host_permissions.push(...origins);
    await fs.writeFile(file, JSON.stringify(manifest));
    setExtension(copy);
    return Promise.all(['one','two'].map(name => openProfile(path.join(directory, name))));
  }

  async function invite(host, guest, page) {
    await host.popup.click('#create');
    await waitText(host.popup, '#status', 'Sala conectada');
    if (await host.popup.isVisible('#public')) await host.popup.check('#public');
    await host.popup.click('#invite');
    const link = await host.popup.evaluate(() => navigator.clipboard.text);
    if (page) assert.equal(new URLSearchParams(new URL(link).hash.slice(1)).get('page'), page);
    await guest.demo.goto(link, { waitUntil: 'commit' });
    await waitText(host.popup, '#count', '2 en la sala');
  }

  let desktopPeers;
  async function generic(directory) {
    const pair = await profiles(directory, ['https://show.test/*', 'https://frame.test/*', 'https://play.hbomax.com/*']);
    desktopPeers = pair;
    const [host, guest] = pair;
    const page = 'https://show.test/watch?episode=3';
    const wav = Buffer.from(await (await fetch(url + 'demo.wav')).arrayBuffer());
    for (const { demo } of pair) {
      await demo.route('https://show.test/**', route => route.fulfill({
        contentType: 'text/html', body: '<iframe src="https://frame.test/player"></iframe>'
      }));
      const src = 'data:audio/wav;base64,' + wav.toString('base64');
      await demo.route('https://frame.test/**', route => route.fulfill({
        contentType: 'text/html', body: '<audio controls src="' + src + '"></audio><audio muted src="' + src + '"></audio>'
      }));
    }
    await host.demo.goto(page);
    await host.demo.frames()[1].waitForFunction(() => document.querySelector('audio').readyState >= 3);
    await invite(host, guest, page);
    const [a, b] = pair.map(p => p.demo.frames()[1]);
    await command(a, { position: 37, paused: true });
    await waitPlayback(b, { position: 37, paused: true });
    assert.equal(await b.evaluate(() => document.querySelectorAll('audio')[1].currentTime), 0);
    for (const frame of [a,b]) {
      await frame.evaluate(() => {
        const el = document.querySelector('audio');
        el.replaceWith(el.cloneNode(true));
      });
      await frame.waitForFunction(() => document.querySelector('audio').readyState >= 3);
    }
    await waitPlayback(b, { position: 0, paused: true });
    await command(a, { position: 15, paused: true });
    await waitPlayback(b, { position: 15, paused: true });
    const result = await host.worker.evaluate(async page => {
      const secret = page + '&token=private';
      return [publicPage(secret), canonical(secret), publicPage('https://127.0.0.1/'),
        publicPage('https://user:pass@show.test/'), [...sessions.values()][0].wire,
        await wireIdentity(canonical(secret)), [...sessions.values()][0].rtt];
    }, page);
    assert.deepEqual(result.slice(0,4), [null,page,null,null]);
    assert.match(result[4], /^sha256:[a-f0-9]{64}$/);
    assert.equal(result[4], result[5]);
    assert.ok(result[6] >= 0);
    await host.demo.evaluate(() => history.pushState({}, '', '?episode=4'));
    await host.popup.locator('#home').waitFor({ state: 'visible' });
    await guest.popup.click('#leave');
    const clean = 'https://play.hbomax.com/video/watch/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222';
    for (const peer of pair) {
      await peer.demo.route('https://play.hbomax.com/**', route => route.fulfill({
        contentType: 'text/html', body: '<audio controls src="data:audio/wav;base64,' + wav.toString('base64') + '"></audio>'
      }));
    }
    await host.demo.goto(clean + '?token=private&episode=3#user');
    await host.demo.waitForFunction(() => document.querySelector('audio').readyState >= 3);
    await invite(host, guest, clean);
    assert.equal(guest.demo.url(), clean);
    await command(guest.demo, { position: 20 });
    await waitPlayback(host.demo, { position: 20, paused: true });
    assert.equal(await host.worker.evaluate(() => publicPage('https://play.hbomax.com/account/' + 'a'.repeat(36))), null);
    console.log('PASS — ruta de HBO Max simulada, enlace sin parámetros privados y control del invitado.');
    console.log('PASS — permisos preconcedidos, enlace, iframe, dos pistas, reemplazo, privacidad, RTT y navegación.');
  }

  async function desktop() {
    const wav = Buffer.from(await (await fetch(url + 'demo.wav')).arrayBuffer());
    const [host,guest] = await Promise.all(desktopPeers.map(async ({ popup, worker }, i) => {
      const page = await popup.context().newPage();
      page.setDefaultTimeout(8000);
      await page.addInitScript(index => {
        window.__TAURI__ = { core: { invoke: async (name, args) => {
          if (name === 'detected') return index ? ['Firefox'] : ['Chrome', 'Brave'];
          if (name === 'profiles') return [['Default', 'Uno'], ['Profile 1', 'Dos']];
          if (name === 'install' && args.name === 'Brave' && args.profile === 'Profile 1') return 'installed';
          if (name === 'prepare') return args.name === 'Firefox' ? 'Firefox/manifest.json' : 'Chromium';
          throw new Error('Acción inesperada');
        } } };
      }, i);
      await page.goto(new URL('/ui/index.html', worker.url()).href);
      await page.click('#setup');
      assert.equal(await page.inputValue('#browser'), i ? 'Firefox' : '');
      if (!i) {
        assert.ok(await page.isDisabled('#prepare'));
        await page.selectOption('#browser', 'Brave');
        await page.waitForSelector('#profile');
        assert.ok(await page.isDisabled('#install'));
        await page.selectOption('#profile', 'Profile 1');
        await page.click('#install');
        await waitText(page, '#progress', 'DalePlay instalado');
      }
      await page.click('#prepare');
      await page.waitForSelector('#folder');
      assert.equal(await page.inputValue('#folder'), i ? 'Firefox/manifest.json' : 'Chromium');
      await page.click('.close');
      await page.evaluate(() => { delete window.__TAURI__; });
      await page.selectOption('#server', { index: 1 });
      await page.setInputFiles('#file', { name: i + '.wav', mimeType: 'audio/wav', buffer: wav });
      return page;
    }));
    await host.click('#create');
    await waitText(host, '#status', 'Anfitrión');
    await guest.fill('#code', await host.inputValue('#share'));
    await guest.click('#join');
    await waitText(host, '#status', '2 en la sala');
    await host.evaluate(() => { document.querySelector('video').currentTime = 37; });
    await guest.waitForFunction(() => Math.abs(document.querySelector('video').currentTime - 37) < .15);
    await guest.evaluate(() => { document.querySelector('video').currentTime = 10; });
    await host.waitForFunction(() => Math.abs(document.querySelector('video').currentTime - 10) < .15);
    assert.equal(await guest.isVisible('#host-only'), false);
    await host.check('#host-only');
    await waitText(guest, '#status', 'Solo controla');
    await guest.evaluate(() => { document.querySelector('video').currentTime = 44; });
    await guest.waitForFunction(() => Math.abs(document.querySelector('video').currentTime - 10) < .15);
    await host.uncheck('#host-only');
    await waitText(guest, '#status', '2 en la sala');
    await host.evaluate(() => document.querySelector('video').play());
    await guest.waitForFunction(() => !document.querySelector('video').paused);
    await guest.evaluate(() => document.querySelector('video').pause());
    await host.waitForFunction(() => document.querySelector('video').paused);
    await guest.evaluate(() => document.querySelector('video').play());
    await host.waitForFunction(() => !document.querySelector('video').paused);
    console.log('PASS — pausa y reproducción desde el invitado de escritorio.');
    await host.click('#leave');
    await waitText(guest, '#status', 'Esperando');
    console.log('PASS — interfaz de escritorio en Chromium, dos archivos, salto, reproducción y salida.');
  }

  async function external(directory) {
    const targets = [
      'https://media.w3.org/2010/05/sintel/trailer.webm',
      'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.webm',
      'https://www.youtube.com/watch?v=aqz-KE-bpKQ'
    ];
    const [host, guest] = await profiles(directory, targets.slice(0,2).map(t => new URL(t).origin + '/*'));
    for (const target of targets) {
      const site = new URL(target).hostname;
      if (process.env.DALEPLAY_SITE && site !== process.env.DALEPLAY_SITE) continue;
      let step = 'carga';
      try {
        await host.demo.goto(target, { waitUntil: 'domcontentloaded', timeout: 20000 });
        await host.demo.waitForFunction(() => document.querySelector('video')?.readyState >= 2);
        step = 'invitación';
        await invite(host, guest, site === 'www.youtube.com' ? null : target);
        const points = site === 'www.youtube.com' ? [0,37,60,68] : [1,2];
        const modes = process.env.DALEPLAY_MODE ? [process.env.DALEPLAY_MODE === 'paused'] : [true,false];
        for (const paused of modes) {
          for (const time of points) {
            step = [time, paused];
            await host.demo.evaluate(({ time, paused }) => {
              const v = document.querySelector('video');
              if (paused) v.pause(); else v.play().catch(() => {});
              v.currentTime = time;
            }, { time, paused });
            if (!paused && site === 'www.youtube.com' && time === 0) {
              await guest.demo.evaluate(() => document.querySelector('video').play().catch(() => {}));
            }
            const deadline = Date.now() + 25000;
            let positions;
            while (Date.now() < deadline) {
              positions = await Promise.all([host, guest].map(peer => peer.demo.evaluate(() => {
                const v = document.querySelector('video');
                return [v.currentTime, v.paused, v.readyState, v.seeking];
              }).catch(() => [0, null, 0, true])));
              if (positions.every(([p, state, ready, seeking]) => state === paused && ready >= 2 &&
                  !seeking && (paused ? Math.abs(p - time) < .25 : p >= time && p < time + 10)) &&
                  Math.abs(positions[0][0] - positions[1][0]) < .75) break;
              await sleep(80);
            }
            assert.ok(Date.now() < deadline, 'No se confirmó la sincronización');
            const recoveries = await Promise.all([host, guest].map(peer => peer.worker.evaluate(() =>
              [...sessions.values()][0]?.recoveries ?? 0)));
            console.log('PASS', site, step, positions.map(v => v[0].toFixed(2)), 'recargas', recoveries);
          }
        }
        console.log('PASS', site, modes.map(paused => paused ? 'pausa' : 'reproducción').join(' y '));
      } catch (e) {
        for (const peer of [host,guest]) console.log(await peer.demo.evaluate(() => {
          const v = document.querySelector('video');
          return [v?.currentTime, v?.readyState, v?.seeking, v?.paused, Boolean(document.querySelector('.ad-showing'))];
        }).catch(() => null), await peer.popup.locator('#status').innerText());
        console.log('INCOMPLETO', site, step, e.name, e.message.split('\n')[0].split(' at ')[0].slice(0,85),
          await host.demo.evaluate(() => document.querySelector('video')?.readyState).catch(() => null));
        process.exitCode = 1;
      } finally {
        for (const p of [host,guest]) {
          if (await p.popup.isVisible('#leave')) await p.popup.click('#leave');
          await p.demo.goto('about:blank');
        }
      }
    }
  }
  return { generic, desktop, external };
};
