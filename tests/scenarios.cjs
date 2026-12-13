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
    await host.popup.evaluate(() => { navigator.clipboard.text = ''; });
    await host.popup.click('#invite');
    await host.popup.waitForFunction(() => navigator.clipboard.text.startsWith('http'));
    const link = await host.popup.evaluate(() => navigator.clipboard.text);
    if (page && !process.env.DALEPLAY_ONLINE) {
      assert.match(new URL(link).hash, /^#s=[\w-]{22}$/);
      assert.equal(await host.worker.evaluate(token => resolveInvite(token).then(i => i.page), link.split('#s=')[1]), page);
    }
    await guest.demo.goto(link, { waitUntil: 'commit' });
    await waitText(host.popup, '#count', '2 en la sala');
  }

  let desktopPeers;
  async function generic(directory) {
    const pair = await profiles(directory, ['https://show.test/*', 'https://frame.test/*', 'https://play.hbomax.com/*', 'https://www.disneyplus.com/*']);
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
    assert.deepEqual(result.slice(0,4), [page,page,null,null]);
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
    for (const peer of pair) await peer.popup.click('#leave');
    await sharedPlayback(directory, pair, wav);
  }

  async function sharedPlayback(directory, pair, wav) {
    const [host, guest] = pair;
    const other = await openProfile(path.join(directory, 'third'));
    const peers = [...pair, other];
    const page = 'https://www.disneyplus.com/es-419/play/11111111-1111-4111-8111-111111111111';
    for (const peer of peers) {
      await peer.demo.route('https://www.disneyplus.com/**', route => route.fulfill({
        contentType: 'text/html', body: '<audio controls src="data:audio/wav;base64,' + wav.toString('base64') +
          '"></audio><script>const audio = document.querySelector("audio"); window.seeks = 0;' +
          'audio.onseeking = () => { window.seeks++; audio.pause(); };</script>'
      }));
    }
    await host.demo.goto(page + '?contextId=' + 'a'.repeat(4000) + '&token=private#profile');
    await host.demo.waitForFunction(() => document.querySelector('audio').readyState >= 3);
    await invite(host, guest, page);
    const link = await host.popup.evaluate(() => navigator.clipboard.text);
    await other.demo.goto(link, { waitUntil: 'commit' });
    for (const peer of peers) {
      await waitText(peer.popup, '#count', '3 en la sala');
      await waitText(peer.popup, '#control', 'Reproducir para todos');
      await peer.demo.click('body', { position: { x: 5, y: 1 } });
    }
    const all = state => Promise.all(peers.map(peer => waitPlayback(peer.demo, state)));
    await host.popup.click('#control');
    await all({ paused: false });
    for (const [peer, position] of [[guest, 42], [other, 13], [host, 25]]) {
      await command(peer.demo, { position });
      await all({ position, paused: false, tolerance: 2 });
      await sleep(650);
      await all({ paused: false });
    }
    await waitText(guest.popup, '#control', 'Pausar para todos');
    await guest.popup.click('#control');
    await all({ paused: true });
    const snapshots = () => Promise.all(peers.map(peer => peer.demo.evaluate(() =>
      [window.seeks, document.querySelector('audio').currentTime, document.querySelector('audio').paused])));
    await sleep(400);
    const paused = await snapshots();
    await sleep(4300);
    assert.deepEqual(await snapshots(), paused);
    await waitText(other.popup, '#control', 'Reproducir para todos');
    await other.popup.click('#control');
    await all({ paused: false });
    await sleep(2500);
    (await snapshots()).forEach(([count, time, stopped], i) => {
      assert.equal(stopped, false);
      assert.equal(count, paused[i][0]);
      assert.ok(time > paused[i][1] + 2);
    });
    for (const peer of peers) await peer.popup.click('#leave');
    console.log('PASS — Disney+ simulado, tres perfiles, saltos con pausa automática y panel sin repeticiones.');
    const long = 'https://www.disneyplus.com/catalog/' + 'una-pelicula-con-titulo-largo-'.repeat(32) + 'final' +
      '/11111111-1111-4111-8111-111111111111';
    await host.demo.goto(long + '?tracking=omit');
    await host.demo.waitForFunction(() => document.querySelector('audio').readyState >= 3);
    await invite(host, guest, long);
    const token = await host.popup.evaluate(() => navigator.clipboard.text.split('#s=')[1]);
    assert.equal(await host.worker.evaluate(async token => {
      const invalid = (token[0] === 'a' ? 'b' : 'a') + token.slice(1);
      return resolveInvite(invalid).then(() => false, () => true);
    }, token), true);
    for (const peer of pair) await peer.popup.click('#leave');
    console.log('PASS — destino largo, enlace corto y rechazo de un enlace alterado.');
    const privatePage = 'https://www.disneyplus.com/private/session?token=secret';
    await host.demo.goto(privatePage);
    await host.demo.waitForFunction(() => document.querySelector('audio').readyState >= 3);
    await host.popup.click('#create');
    await waitText(host.popup, '#status', 'Sala conectada');
    await host.popup.click('#invite');
    const manual = await host.popup.evaluate(() => navigator.clipboard.text);
    assert.match(manual.slice(url.length), /^#m=[\w-]{22}$/);
    await guest.demo.goto(manual);
    await guest.demo.getByText('Abre el mismo video', { exact: false }).waitFor();
    await guest.demo.goto(privatePage);
    await guest.popup.reload();
    await guest.popup.waitForFunction(() => document.querySelector('#code').value.length === 36);
    await guest.popup.getByRole('button', { name: 'Unirme' }).click();
    await waitText(host.popup, '#count', '2 en la sala');
    for (const peer of pair) await peer.popup.click('#leave');
    console.log('PASS — enlace de sala sin dirección privada e ingreso desde la pestaña elegida.');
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
  async function embedded(directory, target) {
    const [host, guest] = await profiles(directory, ['https://*/*']);
    for (const peer of [host, guest]) {
      peer.demo.context().on('page', page => page.close().catch(() => {}));
    }
    async function load(peer) {
      await peer.demo.waitForSelector('#player-iframe', { timeout: 20000 });
      const wrapper = peer.demo.frameLocator('#player-iframe');
      await wrapper.locator('#tutorialSkip').click({ timeout: 4000 }).catch(() => {});
      await wrapper.locator('.play-button-overlay').click({ timeout: 6000 });
      const video = wrapper.frameLocator('#iframePlayer').locator('video');
      await video.waitFor({ timeout: 15000 });
      await video.evaluate(v => { if (v.readyState === 0) return new Promise(ok => v.onloadedmetadata = () => ok()); },
        null, { timeout: 12000 });
      return video;
    }
    await host.demo.goto(target, { waitUntil: 'domcontentloaded', timeout: 20000 });
    const a = await load(host);
    await host.popup.click('#create');
    await waitText(host.popup, '#status', 'Sala conectada');
    await host.popup.check('#public');
    await host.popup.click('#invite');
    await host.popup.waitForFunction(() => navigator.clipboard.text.includes('#s='));
    const link = await host.popup.evaluate(() => navigator.clipboard.text);
    await guest.demo.goto(link, { waitUntil: 'commit' });
    await guest.demo.waitForURL(target, { waitUntil: 'domcontentloaded', timeout: 20000 });
    const b = await load(guest);
    await waitText(host.popup, '#count', '2 en la sala');
    const stats = async () => Promise.all([a,b].map(v => v.evaluate(el => [el.duration, el.currentTime, el.paused])));
    console.log('Sala', await stats());
    for (const [video, position] of [[a, 37], [b, 12]]) {
      await video.evaluate((el, pos) => { el.pause(); el.currentTime = pos; }, position);
      for (let i = 0; i < 40; i++) {
        if ((await stats()).every(([d,t,paused]) => d > 120 && paused && Math.abs(t - position) < .5)) break;
        await sleep(250);
      }
      const result = await stats();
      console.log('Salto', position, result);
      assert.ok(result.every(([d,t,paused]) => d > 120 && paused && Math.abs(t - position) < .5));
    }
    await waitText(host.popup, '#control', 'Reproducir para todos');
    await host.popup.click('#control');
    for (let i = 0; i < 32; i++) {
      if ((await stats()).every(([, t, paused]) => !paused && t > 13)) break;
      await sleep(250);
    }
    const playing = await stats();
    console.log('Reproducción', playing);
    assert.ok(playing.every(([, t, paused]) => !paused && t > 13));
    await waitText(guest.popup, '#control', 'Pausar para todos');
    await guest.popup.click('#control');
    await sleep(2600);
    const stopped = await stats();
    console.log('Pausa', stopped);
    assert.ok(stopped.every(([, , paused]) => paused));
    assert.ok(Math.abs(stopped[0][1] - stopped[1][1]) < .3);
  }
  return { generic, desktop, external, embedded };
};
