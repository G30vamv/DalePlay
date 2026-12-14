const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { randomBytes, generateKeyPairSync, createHash } = require('node:crypto');
const { spawn, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium } = require('playwright');

const [, , mode, dir, name] = process.argv;
assert.match(name, /^app\.daleplay\.preview_[a-f0-9]{32}$/);
assert.equal(dir, path.resolve('target', name));
const extension = path.join(dir, 'connector');
const manifest = path.join(dir, 'host.json');
const binary = path.resolve('desktop/target/debug');
const browserOptions = process.env.DALEPLAY_TEST_BRAVE ?
  {executablePath:process.env.DALEPLAY_TEST_BRAVE} : {channel:'chromium'};
const home = 'http://127.0.0.1:3192/';

function prepare() {
  if(process.env.DALEPLAY_TEST_ROOMS==='firefox') return require('./firefox.cjs').prepare(dir,name);
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({type:'spki',format:'der'});
  const id = createHash('sha256').update(key).digest('hex').slice(0,32)
    .replace(/./g, hex => String.fromCharCode(97 + parseInt(hex,16)));
  require('../scripts/connector.cjs')(extension);
  const config = require('../connector/manifest.json');
  config.key = key.toString('base64');
  // The runner invokes the same click handler directly, without the activeTab grant.
  config.host_permissions = ['http://127.0.0.1/*','https://watch.test/*','https://embed.test/*','https://player.test/*'];
  fs.writeFileSync(path.join(extension,'manifest.json'), JSON.stringify(config));
  const worker = path.join(extension, 'worker.js');
  fs.writeFileSync(worker, fs.readFileSync(worker,'utf8')
    .replace('app.daleplay.connector', name)
    .replace('const failed = Boolean', 'console.log(chrome.runtime.lastError?.message || "closed"); const failed = Boolean'));
  fs.writeFileSync(manifest, JSON.stringify({
    name, description:'DalePlay local test', type:'stdio',
    path:path.join(binary,'examples','native_preview.exe'),
    allowed_origins:['chrome-extension://' + id + '/']
  }));
}

async function useVideo(page) {
  // Generate a short, seekable VP9 sample without fetching third-party media.
  const frames = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 96;
    canvas.height = 54;
    const context = canvas.getContext('2d');
    return Array.from({length:120}, (_, i) => {
      context.fillStyle = '#121019';
      context.fillRect(0,0,96,54);
      context.fillStyle = '#bd9cff';
      context.fillRect(0,25,i*0.8,4);
      return canvas.toDataURL('image/jpeg').split(',')[1];
    });
  });
  const browsers = process.env.PLAYWRIGHT_BROWSERS_PATH;
  const ffmpeg = fs.readdirSync(browsers).find(file => file.startsWith('ffmpeg-'));
  const file = path.join(dir,'sample.webm');
  execFileSync(path.join(browsers,ffmpeg,'ffmpeg-win64.exe'),
    ['-loglevel','error','-f','image2pipe','-framerate','2','-vcodec','mjpeg','-i','pipe:0',
      '-c:v','libvpx-vp9','-threads','1','-g','2',file],
    {windowsHide:true,input:Buffer.concat(frames.map(frame=>Buffer.from(frame,'base64')))});
  await page.evaluate(data => {
    const video = document.createElement('video');
    video.muted = true;
    video.src = URL.createObjectURL(new Blob([Uint8Array.from(atob(data), c=>c.charCodeAt(0))],
      {type:'video/webm'}));
    document.querySelector('audio').replaceWith(video);
  }, fs.readFileSync(file,'base64'));
  await page.waitForFunction(() => document.querySelector('video').videoWidth === 96);
}

async function check(start) {
  const env = { ...process.env, DALEPLAY_PREVIEW_TOKEN: randomBytes(32).toString('hex'),
    DALEPLAY_PREVIEW_ORIGIN: JSON.parse(fs.readFileSync(manifest)).allowed_origins[0],
    DALEPLAY_PREVIEW_TEST: start, WEBVIEW2_USER_DATA_FOLDER: path.join(dir,'webview-'+start),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--disable-gpu --disable-background-networking' };
  const ctx = await chromium.launchPersistentContext(path.join(dir, start), {
    env, ...browserOptions, headless:true,
    args:['--disable-gpu','--disable-background-networking','--mute-audio',
      '--disable-extensions-except='+extension, '--load-extension='+extension]
  });
  let app;
  try {
    const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker',{timeout:5000});
    assert.equal(new URL(worker.url()).href,env.DALEPLAY_PREVIEW_ORIGIN+'worker.js');
    worker.on('console', msg => console.log(msg.text()));
    const page = ctx.pages()[0];
    page.setDefaultTimeout(6500);
    await page.goto(home);
    if (start === 'warm') await useVideo(page);
    await page.waitForFunction(() => document.querySelector('video,audio')?.readyState >= 3);
    await page.evaluate(() => {
      const media = document.querySelector('video,audio');
      window.events = [];
      for (const event of ['play','pause','seeked']) media.addEventListener(event, () => window.events.push(event));
      media.currentTime = 12;
    });
    if (start === 'warm') {
      app = spawn(path.join(binary,'daleplay-desktop.exe'),['--seconds','10','--check-connector'],
        { env, windowsHide:true, stdio:'ignore' });
      await delay(1000);
      assert.equal(app.exitCode, null);
    }
    // A popup opened as a tab does not inherit activeTab. Target the demo explicitly.
    const panel = await ctx.newPage();
    await panel.addInitScript(url=>{
      const query=chrome.tabs.query.bind(chrome.tabs);
      chrome.tabs.query=()=>query({url});
    },home);
    await panel.goto(new URL('popup.html',worker.url()).href);
    if (start === 'cold') {
      await panel.waitForSelector('#all:visible',{timeout:1800});
      const height = await panel.evaluate(()=>Math.ceil(document.body.getBoundingClientRect().bottom)+16);
      const shot = await panel.screenshot({clip:{x:0,y:0,width:328,height}});
      await page.setViewportSize({width:1280,height:800});
      await page.evaluate(data=>{
        const panel=document.createElement('img');
        panel.src='data:image/png;base64,'+data;
        panel.style.cssText='width:328px;border:1px solid #605373;border-radius:16px;box-shadow:0 20px 50px #0006';
        document.body.style.cssText='display:flex;justify-content:center;align-items:center;gap:48px';
        document.body.append(panel);
        return panel.decode();
      },shot.toString('base64'));
      fs.mkdirSync('target/store-art',{recursive:true});
      await page.screenshot({path:'target/store-art/demo.png'});
    }
    await panel.click('#connect',{timeout:2500});
    await panel.getByRole('button',{name:'Desconectar pestaña'}).waitFor({timeout:2500});
    await page.waitForFunction(() => {
      const media = document.querySelector('video,audio');
      return media.paused && Math.abs(media.currentTime-37)<.1 && !media.seeking;
    });
    await page.evaluate(async () => {
      const media=document.querySelector('video,audio');
      media.currentTime=51;
      await media.play();
    });
    await page.waitForFunction(() => document.querySelector('video,audio').paused);
    await delay(350);
    assert.deepEqual(await page.evaluate(() => window.events.filter(e => e !== 'seeked')),
      ['play','pause','play','pause']);
    assert.equal(await page.evaluate(() => window.events.filter(e => e==='seeked').length),3);
    await panel.getByRole('button',{name:'Desconectar pestaña'}).click({timeout:2500});
    await panel.getByRole('button',{name:/^Conectar (pestaña|con acceso limitado)$/}).waitFor({timeout:2000});
    assert.equal(await worker.evaluate(() => Boolean(selected)),false);
    console.log('PASS',start,'· navegador ↔ WebView · 12 s, play, pausa, 37 s, 51 s, play, pausa y desconexión sin ecos');
  } catch (error) {
    console.log('Estado',await workerStatus(ctx));
    throw error;
  } finally {
    await ctx.close();
    if (app && app.exitCode === null) await once(app,'exit');
  }
}

async function workerStatus(ctx) {
  return ctx.serviceWorkers()[0]?.evaluate(async () => {
    const [tab] = await chrome.tabs.query({active:true});
    return chrome.action.getTitle({tabId:tab.id});
  });
}

async function checkRoom() {
  const peers = [];
  const apps = [];
  const online = process.env.DALEPLAY_TEST_ROOMS === 'online';
  const episodes = process.env.DALEPLAY_TEST_ROOMS === 'episodes';
  const base = online || episodes ? 'https://watch.test/movie/episode-1' : 'http://127.0.0.1:3190/';
  const server = spawn(path.resolve('target/debug/daleplay.exe'), [], {
    windowsHide: true, env: { ...process.env, DALEPLAY_BIND: '127.0.0.1:3190' }
  });
  const wait = async (label, condition, limit = 2200) => {
    const end = Date.now() + limit;
    do {
      if (await condition()) return;
      await delay(35);
    } while (Date.now() < end);
    throw Error(label);
  };
  try {
    await once(server.stdout, 'data', { signal: AbortSignal.timeout(4000) });
    if (online) {
      const response = await fetch('https://daleplay-ny15.onrender.com/health',{signal:AbortSignal.timeout(100000)});
      if (!response.ok) throw Error('Servidor no disponible antes del ensayo');
    }
    const wav = (online || episodes) && Buffer.from(await (await fetch('http://127.0.0.1:3190/demo.wav')).arrayBuffer()).toString('base64');
    for (let i = 0; i < 3; i++) {
      const env = { ...process.env, DALEPLAY_PREVIEW_TOKEN: randomBytes(32).toString('hex'),
        DALEPLAY_PREVIEW_ORIGIN: JSON.parse(fs.readFileSync(manifest)).allowed_origins[0],
        DALEPLAY_PREVIEW_TEST: 'warm', WEBVIEW2_USER_DATA_FOLDER: path.join(dir, 'webview-room-' + i),
        WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--disable-gpu --disable-background-networking' };
      const ctx = await chromium.launchPersistentContext(path.join(dir, 'room-' + i), {
        env, ...browserOptions, headless: true, args: ['--disable-gpu', '--disable-background-networking',
          '--mute-audio', '--disable-extensions-except=' + extension, '--load-extension=' + extension]
      });
      const peer = { ctx, env, checks: new Set() };
      peers.push(peer);
      peer.worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker', { timeout: 5000 });
      peer.worker.on('console', value => console.log(value.text()));
      peer.page = ctx.pages()[0];
      if (online || episodes) {
        await peer.page.route('https://watch.test/**', r => r.fulfill({contentType:'text/html',
          body:'<iframe allow="autoplay" width="800" height="450" src="https://embed.test/"></iframe>'}));
        await peer.page.route('https://embed.test/**', r => r.fulfill({contentType:'text/html',
          body:'<iframe allow="autoplay" width="720" height="400" src="https://player.test/"></iframe>'}));
        await peer.page.route('https://player.test/**', r => r.fulfill({contentType:'text/html',
          body:'<audio controls src="data:audio/wav;base64,' + wav + '"></audio>'}));
      }
      await peer.page.goto(base);
      if (online || episodes) peer.page = peer.page.frame({url:'https://player.test/'});
      await peer.page.waitForFunction(() => document.querySelector('audio').readyState >= 3);
      await peer.page.evaluate(() => {
        const audio = document.querySelector('audio');
        audio.muted = true;
        window.counts = { play: 0, pause: 0, seeked: 0 };
        for (const e in counts) audio.addEventListener(e, () => counts[e]++);
      });
    }
    async function launch(peer, code = '') {
      const app = spawn(path.join(binary,'daleplay-desktop.exe'), ['--seconds',online || episodes ? '18' : '14','--check-connector-room'],
        { env: { ...peer.env, DALEPLAY_TEST_ROOM: episodes ? 'local:'+code : code }, windowsHide:true, stdio:['ignore','pipe','inherit'] });
      apps.push(app);
      require('node:readline').createInterface({ input: app.stdout }).on('line', line => {
        if (!line.startsWith('CHECK ')) return;
        const value = line.slice(6);
        if (/^[a-f0-9-]{36}$/.test(value)) peer.code = value;
        else if (value.startsWith('link-')) peer.link = 'https://daleplay-ny15.onrender.com/#s=' + value.slice(5);
        else peer.checks.add(value);
      });
      await wait('inicio de la app', () => peer.checks.has('ready'), 5000);
      await peer.worker.evaluate(async url => {
        const [tab] = await chrome.tabs.query({ url });
        await toggle(tab);
      }, base);
      await wait('entrada', () => peer.code, online ? 7500 : 4000);
      await wait('confirmación de la app',()=>peer.worker.evaluate(async()=>Boolean(selected?.confirmed) &&
        await chrome.action.getBadgeText({tabId:selected.tabId})==='ON'));
      if (code) assert.ok(peer.code === peers[0].code);
    }
    const [host, first, second] = peers;
    const snapshots = () => Promise.all(peers.map(({ page }) => page.evaluate(() => {
      const a = document.querySelector('audio');
      return { paused: a.paused, position: a.currentTime, counts };
    })));
    const at = (position, paused = true) => wait('posición ' + position, async () =>
      (await snapshots()).every(s => s.paused === paused && Math.abs(s.position - position) < (paused ? .15 : 1.5)));
    const seek = (peer, pos) => peer.page.evaluate(p => { document.querySelector('audio').currentTime = p; }, pos);
    const checked = name => wait(name, () => [first, second].every(p => p.checks.has(name)));
    await launch(host);
    if (online) await wait('enlace', () => host.link, 3000);
    await Promise.all([launch(first, host.link || host.code), launch(second, host.code)]);
    await delay(200);
    if (episodes) {
      const root = peer => peer.ctx.pages()[0];
      const check = async (number,time) => {
        const suffix='/episode-'+number;
        await wait('navegación '+number,()=>peers.every(p=>root(p).url().endsWith(suffix)),3500);
        await wait('reproductor '+number,async()=> (await Promise.all(peers.map(p=>
          p.worker.evaluate(s=>selected?.media?.endsWith(s) && Boolean(selected?.page),suffix)))).every(Boolean),3000);
        for (const p of peers) p.page=root(p).frame({url:'https://player.test/'});
        await seek(host,time);
        await wait('sincronía '+number,async()=> (await Promise.all(peers.map(p=>
          p.page.evaluate(()=>document.querySelector('audio').currentTime)))).every(t=>Math.abs(t-time)<.15),3000);
      };
      await root(host).goto('https://watch.test/movie/episode-2');
      await check(2,16);
      await root(host).evaluate(()=>window.addEventListener('message',event=>{
        if (event.origin==='https://player.test' && event.data==='ended') history.pushState({},'', '/movie/episode-3');
      },{once:true}));
      await host.page.evaluate(async()=>{
        const a=document.querySelector('audio');
        a.addEventListener('ended',()=>{
          a.load(); // the next item reuses the same player and test track
          top.postMessage('ended','https://watch.test');
        },{once:true});
        a.currentTime=a.duration-.25;
        await a.play();
      });
      await check(3,29);
      await root(first).goto('https://watch.test/movie/episode-4');
      await check(4,21);
      await host.page.evaluate(()=>{
        const a=document.querySelector('audio');
        const replacement=a.cloneNode(true);
        a.replaceWith(replacement);
        replacement.currentTime=19;
      });
      await wait('sustitución del reproductor',async()=> (await Promise.all(peers.map(p=>
        p.page.evaluate(()=>document.querySelector('audio').currentTime)))).every(t=>Math.abs(t-19)<.15),3500);
      await seek(host,44);
      await checked('locked');
      await root(second).goto('https://watch.test/movie/episode-5');
      await check(4,46);
      assert.ok(root(host).url().endsWith('episode-4'));
      await root(host).evaluate(()=>{
        document.body.insertAdjacentHTML('beforeend',
          '<a href="/movie/episode-5">Siguiente episodio</a><a rel="next" href="https://example.org/out">Externo</a>');
      });
      await host.page.evaluate(async()=>{
        const a=document.querySelector('audio');
        a.muted=true;
        a.currentTime=a.duration-.3;
        await a.play();
      });
      await wait('avance sin intervención',()=>peers.every(p=>root(p).url().endsWith('/episode-5')),5500);
      await wait('reproducción automática',async()=> (await Promise.all(peers.map(p=>
        root(p).frame({url:'https://player.test/'})?.evaluate(()=>document.querySelector('audio')?.paused===false)
      ))).every(Boolean),3500);
      await root(host).goto('https://embed.test/');
      await wait('salida por cambio de dominio',()=>host.worker.evaluate(()=>!selected));
      console.log('PASS tres apps · navegación, avance SPA y por enlace, reproducción, invitado, reemplazo, bloqueo, dominio');
      return;
    }
    await host.page.evaluate(() => document.querySelector('audio').play());
    await at(0, false);
    await first.page.evaluate(() => document.querySelector('audio').pause());
    await wait('pausa del invitado', async () => (await snapshots()).every(s => s.paused));
    if (online) {
      await delay(250);
      await seek(second, 37);
      await at(37);
      await seek(first, 12);
      await at(12);
      assert.ok((await snapshots()).every(s => s.counts.play === 1 && s.counts.pause === 1));
      const next = 'https://watch.test/movie/episode-2';
      await host.ctx.pages()[0].goto(next);
      await wait('episodio en Internet',async()=> (await Promise.all(peers.map(p=>
        p.worker.evaluate(url=>selected?.media===url && Boolean(selected?.page),next)))).every(Boolean),5000);
      for (const peer of peers) peer.page=peer.ctx.pages()[0].frame({url:'https://player.test/'});
      await seek(host,23);
      await wait('posición del nuevo episodio en Internet',async()=> (await Promise.all(peers.map(p=>
        p.page.evaluate(()=>document.querySelector('audio').currentTime)))).every(t=>Math.abs(t-23)<.15),4000);
      console.log('PASS Render WSS · tres apps, enlace corto, código, marcos anidados, reproducción, pausa, saltos y cambio de episodio');
      return;
    }
    await seek(second, 37);
    await at(37);
    await checked('locked');
    await seek(first, 22);
    await delay(300);
    assert.equal((await snapshots())[0].position, 37);
    await checked('unlocked');
    await at(37);
    await seek(first, 51);
    await checked('offline');
    await checked('resumed');
    await at(51);
    await seek(second, 12);
    await at(12);
    const before = await snapshots();
    await delay(300);
    assert.deepEqual(await snapshots(), before);
    assert.ok(before.every(s => s.counts.play === 1 && s.counts.pause === 1));
    await second.page.evaluate(()=>document.querySelector('audio').play());
    await at(12,false);
    await seek(first,28);
    await at(28,false);
    await delay(400);
    assert.ok((await snapshots()).every(s=>!s.paused && s.counts.pause===1));
    console.log('PASS tres apps nativas · sala, reproducción, pausa, saltos, bloqueo, desbloqueo y reconexión');
  } catch (error) {
    for (const p of peers) console.error('Estado', await workerStatus(p.ctx),await p.worker.evaluate(()=>{const s=selected?.last;return [s?.paused,s?.blocked,s?.position,s?.ack,selected?.epoch] }).catch(()=>null), Boolean(p.code), [...p.checks],
      await p.page?.evaluate(() => [document.querySelector('audio')?.currentTime, window.counts]).catch(() => null));
    throw error;
  } finally {
    await Promise.all(peers.map(p => p.ctx.close()));
    await Promise.all(apps.map(app => app.exitCode === null ? once(app,'exit') : null));
    if (server.exitCode === null) server.kill();
  }
}

async function test() {
  if(process.env.DALEPLAY_TEST_ROOMS==='firefox') return require('./firefox.cjs').run(dir);
  if (['1','online','episodes'].includes(process.env.DALEPLAY_TEST_ROOMS)) return checkRoom();
  const server=spawn(path.resolve('target/debug/daleplay.exe'),[],{
    windowsHide:true, env:{...process.env, DALEPLAY_BIND:'127.0.0.1:3192'} });
  try {
    await once(server.stdout,'data',{signal:AbortSignal.timeout(4000)});
    await check('cold');
    await check('warm');
  } finally {
    if (server.exitCode===null) server.kill();
  }
}
if (mode==='prepare') prepare();
else if (mode==='test') test().catch(error=>{console.error(error); process.exitCode=1;});
else throw Error('Usa tests/connector.ps1');
