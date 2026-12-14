const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const {pathToFileURL} = require('node:url');
(async()=>{
  fs.mkdirSync('target/ui',{recursive:true});
  const browser=await chromium.launch({channel:'chromium',args:['--disable-gpu']});
  try{
    const page=await browser.newPage();
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(3500);
    await page.addInitScript(()=>{
      window.__TAURI__={core:{invoke:async(name,args)=>{
        if(name==='send_report'){
          (window.reports ??= []).push(args.report);
          if(window.offline)throw Error('sin conexión');
          return;
        }
        if(name==='detected')return ['Chrome','Firefox'];
        if(name==='automatic_supported')return args.name==='Chrome';
        if(name==='install'){window.installArgs=args;return 'installed';}
        if(name==='store_available')return false;
        if(name==='connector_control')return window.testState || null;
      }}};
    });
    await page.goto(pathToFileURL(path.resolve('desktop/ui/index.html')).href);
    await page.addScriptTag({path:'desktop/src/connector.js'});
    async function check(state){
      for (const [width,height] of [[860,640],[1280,800],[360,720]]){
        await page.setViewportSize({width,height});
        const layout=await page.evaluate(()=>[document.documentElement.scrollWidth, document.documentElement.scrollHeight]);
        assert.ok(layout[0]<=width,state+' '+width+' overflow '+layout);
        if(width===860)await page.screenshot({path:'target/ui/'+state+'.png',fullPage:true});
      }
    }
    await check('inicio');
    await page.waitForSelector('#tab-state[data-state="off"]');
    assert.ok(await page.isDisabled('#create'));
    await page.click('#choose-browser');
    await page.click('#guide-install');
    await page.selectOption('#browser','Chrome');
    await page.waitForSelector('#install');
    await check('instalar');
    await page.click('#install');
    assert.deepEqual(await page.evaluate(()=>window.installArgs),{name:'Chrome'});
    assert.equal(await page.locator('#profile').count(),0);
    assert.doesNotMatch(await page.textContent('#installer'),/reiniciar|pruebas/i);
    await page.selectOption('#browser','Firefox');
    await page.waitForSelector('#install',{state:'hidden'});
    await page.click('#installer .close');
    await page.evaluate(()=>{window.testState={session:1,sample:1,media:'sha256:'+'a'.repeat(64),site:'sha256:'+'b'.repeat(64),paused:true,position:25,duration:90};});
    await page.waitForSelector('#preview');
    await check('navegador');
    assert.equal(await page.getAttribute('#tab-state','data-state'),'on');
    assert.ok(await page.isEnabled('#create'));
    await page.click('#report-settings');
    assert.equal(await page.isChecked('#reports-on'),false);
    await page.evaluate(()=>{
      session={rtt:128};
      browserSource.page='https://www.youtube.com/watch?v=private';
      window.offline=true;
      syncDiagnostics.record('drift',2.5);
    });
    assert.equal(await page.evaluate(()=>window.reports),undefined);
    await page.click('#reports-on');
    await page.evaluate(()=>{syncDiagnostics.record('drift',2.5);syncDiagnostics.record('drift',2.5);});
    const reports=await page.evaluate(()=>window.reports);
    assert.equal(reports.length,1);
    assert.equal(reports[0].site,'youtube.com');
    assert.equal(reports[0].drift_ms,2500);
    assert.ok(!JSON.stringify(reports).includes('private'));
    await page.evaluate(()=>{window.offline=false;window.dispatchEvent(new Event('online'));});
    assert.deepEqual(await page.evaluate(()=>window.reports[1]),reports[0]);
    await page.evaluate(()=>{window.offline=true;syncDiagnostics.record('disconnect');});
    await page.click('#reports-on');
    assert.equal(await page.evaluate(()=>localStorage.getItem('daleplay.diagnostics.v1')),null);
    await page.click('#diagnostics .close');
    await page.evaluate(()=>{session=null;});
    await page.evaluate(()=>{for(const id of ['room','host-setting','links','review'])document.getElementById(id).hidden=false;
      document.getElementById('home').hidden=true;document.getElementById('page-url').textContent='https://ejemplo.test/pelicula';});
    await check('sala');
    assert.deepEqual(errors,[]);
    console.log('PASS inicio, instalación y reproductor en tres tamaños');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
