const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { chromium } = require('playwright');
const prepare = require('../scripts/connector.cjs');

async function main() {
  fs.mkdirSync('target',{recursive:true});
  const root = fs.mkdtempSync(path.resolve('target/store-check-'));
  for(const channel of ['local','chrome','edge','firefox']){
    const dir = path.join(root,channel);
    prepare(dir,channel);
    const m = require(path.join(dir,'manifest.json'));
    assert.equal(m.manifest_version,3);
    assert.equal(!!m.key,channel==='local');
    assert.equal(!!m.background.service_worker,channel!=='firefox');
    assert.ok(!m.host_permissions && !m.content_scripts);
    assert.deepEqual(m.permissions.sort(),['activeTab','nativeMessaging','scripting','storage']);
    for(const f of fs.readdirSync(dir)) {
      assert.match(f,/^(manifest\.json|popup\.html|(worker|popup|media|probe|player)\.js|(16|32|48|128)\.png)$/);
      const data = fs.readFileSync(path.join(dir,f));
      if(f.endsWith('.png')) {
        assert.equal(data.readUInt32BE(16),parseInt(f));
        assert.equal(data.readUInt32BE(20),parseInt(f));
      } else assert.doesNotMatch(data.toString(),/eval\(|new Function|new WebSocket|fetch\(|<script[^>]+src=["']https?:/);
    }
    if(channel==='local'){
      const id = crypto.createHash('sha256').update(Buffer.from(m.key,'base64')).digest('hex').slice(0,32)
        .replace(/./g,c=>String.fromCharCode(97+parseInt(c,16)));
      assert.ok(fs.readFileSync('desktop/src/preview_pipe.rs','utf8').includes('chrome-extension://'+id+'/'));
    }
  }
  const extension = path.join(root,'chrome');
  const ctx = await chromium.launchPersistentContext(path.join(root,'profile'),{
    channel:'chromium',headless:true,args:['--disable-gpu','--disable-background-networking',
      '--disable-extensions-except='+extension,'--load-extension='+extension]
  });
  try {
    const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker',{timeout:5000});
    assert.deepEqual(await worker.evaluate(()=>[
      episodeURL('https://watch.test/movie/2?token=secret'),
      episodePage('https://watch.test/movie/2?token=secret'),
      episodePage('https://watch.test/logout'),
      episodePage('https://user:password@watch.test/movie/2'),
      episodePage('https://127.0.0.1/movie/2'),
      episodePage('https://www.youtube.com/watch?v=abcdefghijk'),
      episodePage('http://watch.test/movie/2')
    ]),['https://watch.test/movie/2',false,false,false,false,true,true]);
    const page = ctx.pages()[0];
    await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<p>Demo</p>'}));
    await page.goto('https://demo.test/');
    assert.deepEqual(await worker.evaluate(async()=>(await chrome.permissions.getAll()).origins),[]);
    assert.equal(await worker.evaluate(async()=>{
      await chrome.action.openPopup();
      return (await chrome.runtime.getContexts({contextTypes:['POPUP']})).length;
    }),1);
    // In headless mode openPopup does not grant activeTab. Check the denied path.
    await worker.evaluate(async()=>toggle((await chrome.tabs.query({active:true,currentWindow:true}))[0]));
    assert.equal(await worker.evaluate(()=>Boolean(selected)),false);
    assert.deepEqual(await worker.evaluate(async()=>(await chrome.permissions.getAll()).origins),[]);
    console.log('PASS cuatro manifiestos, iconos, ID local, panel Chromium limpio y acceso denegado');
    const popup = await ctx.newPage();
    await popup.addInitScript(()=>{
      let connected=false;
      window.browser={
        tabs:{query:async()=>[{id:1,url:'https://'+(location.hash.slice(1)||'a')+'.test/movie'}]},
        action:{getTitle:async()=> 'DalePlay Connector'},
        scripting:{executeScript:async()=>[]},
        runtime:{sendMessage:async({type})=>{
          if(type==='toggle') connected=!connected;
          return {connected};
        }},
        permissions:{
          contains:async()=>localStorage.granted==='yes',
          request:async({origins})=>{
            if(origins.length!==2) throw Error();
            localStorage.requests=Number(localStorage.requests||0)+1;
            localStorage.granted='yes';
            return true;
          }
        }
      };
    });
    const url = new URL('popup.html',worker.url()).href;
    await popup.goto(url);
    await popup.click('#all',{timeout:3000});
    await popup.waitForFunction(()=>document.querySelector('#connect').textContent==='Desconectar pestaña');
    await popup.goto(url+'#b');
    await popup.reload();
    await popup.click('#connect');
    await popup.waitForFunction(()=>document.querySelector('#connect').textContent==='Desconectar pestaña');
    assert.equal(await popup.isVisible('#all'),false);
    assert.equal(await popup.evaluate(()=>localStorage.requests),'1');
    console.log('PASS permiso general simulado una sola vez en dos sitios');
  } finally {await ctx.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1});
