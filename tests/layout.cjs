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
      window.__TAURI__={core:{invoke:async(name)=>{
        if(name==='detected')return ['Chrome','Firefox'];
        if(name==='profiles')return [['Default','Perfil de prueba']];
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
    await page.click('#choose-browser');
    await page.click('#guide-install');
    await page.selectOption('#browser','Chrome');
    await page.waitForSelector('#install');
    await check('instalar');
    await page.click('.close');
    await page.evaluate(()=>{window.testState={session:1,sample:1,media:'sha256:'+'a'.repeat(64),site:'sha256:'+'b'.repeat(64),paused:true,position:25,duration:90};});
    await page.waitForSelector('#preview');
    await check('navegador');
    await page.evaluate(()=>{for(const id of ['room','host-setting','links','review'])document.getElementById(id).hidden=false;
      document.getElementById('home').hidden=true;document.getElementById('page-url').textContent='https://ejemplo.test/pelicula';});
    await check('sala');
    assert.deepEqual(errors,[]);
    console.log('PASS inicio, instalación y reproductor en tres tamaños');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
