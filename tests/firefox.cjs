const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const {once} = require('node:events');
const {spawn} = require('node:child_process');
const {randomBytes} = require('node:crypto');
const {setTimeout: sleep} = require('node:timers/promises');
const id = 'connector@daleplay.app';
const demo = 'http://127.0.0.1:3190/';
const bin = path.resolve('desktop/target/debug');

exports.prepare = (dir,name) => {
  const addon = path.join(dir,'addon');
  require('../scripts/connector.cjs')(addon,'firefox');
  const manifest = path.join(addon,'manifest.json');
  const m = require(manifest);
  m.host_permissions = ['http://127.0.0.1/*'];
  fs.writeFileSync(manifest,JSON.stringify(m));
  const worker = path.join(addon,'worker.js');
  fs.writeFileSync(worker,fs.readFileSync(worker,'utf8').replace('app.daleplay.connector',name) +
    "\nsetTimeout(async()=>{ const [tab]=await api.tabs.query({url:'http://127.0.0.1/*'}); if(tab) await toggle(tab); },500);\n");
  fs.writeFileSync(path.join(dir,'host.json'), JSON.stringify({
    name,description:'DalePlay test',type:'stdio',path:path.join(bin,'examples/native_preview.exe'),
    allowed_extensions:[id]
  }));
};

exports.run = async dir => {
  const profile = path.join(dir,'profile');
  fs.mkdirSync(profile);
  const test = net.createServer();
  test.listen(0,'127.0.0.1');
  await once(test,'listening');
  const port = test.address().port;
  test.close();
  fs.writeFileSync(path.join(profile,'user.js'), [
    'user_pref("marionette.port", '+port+');','user_pref("media.volume_scale","0.0");',
    'user_pref("media.autoplay.default",0);','user_pref("browser.shell.checkDefaultBrowser",false);',
    'user_pref("browser.startup.page",0);','user_pref("browser.aboutwelcome.enabled",false);'
  ].join('\n'));
  const env = {...process.env,DALEPLAY_PREVIEW_TOKEN:randomBytes(32).toString('hex'),
    DALEPLAY_PREVIEW_ORIGIN:id,DALEPLAY_PREVIEW_TEST:'warm',
    WEBVIEW2_USER_DATA_FOLDER:path.join(dir,'webview'),WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--disable-gpu'};
  const server = spawn(path.resolve('target/debug/daleplay.exe'),[],{windowsHide:true,env:{...env,DALEPLAY_BIND:'127.0.0.1:3190'}});
  let ff,app,socket;
  try {
    await once(server.stdout,'data',{signal:AbortSignal.timeout(4000)});
    ff = spawn(path.join(process.env.ProgramFiles,'Mozilla Firefox/firefox.exe'),
      ['-headless','-no-remote','-profile',profile,'-marionette',demo],{env,windowsHide:true,stdio:'ignore'});
    for(let i=0;i<55;i++){
      socket=net.connect(port,'127.0.0.1');
      try{await once(socket,'connect');break;}catch{await sleep(150);}
    }
    let buf=Buffer.alloc(0),seq=0;
    const queue=[];
    socket.on('data',data=>{
      buf=Buffer.concat([buf,data]);
      while(buf.indexOf(':')>0){
        const sep=buf.indexOf(':'),end=sep+1+Number(buf.subarray(0,sep));
        if(buf.length<end)break;
        queue.push(JSON.parse(buf.subarray(sep+1,end)));
        buf=buf.subarray(end);
      }
    });
    async function take(){
      for(let i=0;i<200;i++){if(queue.length)return queue.shift();await sleep(30);}
      throw Error('Firefox no respondió');
    }
    async function send(cmd,params){
      const s=JSON.stringify([0,++seq,cmd,params]);
      socket.write(Buffer.byteLength(s)+':'+s);
      const [,,err,result]=await take();
      if(err)throw Error(cmd+' '+err.error+' '+err.message.slice(0,160));
      return result;
    }
    const evaluate=async script=>(await send('WebDriver:ExecuteScript',{script,args:[],newSandbox:true})).value;
    await take();
    await send('WebDriver:NewSession',{capabilities:{alwaysMatch:{}}});
    await send('WebDriver:Navigate',{url:demo});
    for(let i=0;i<40;i++){
      if(await evaluate('return document.querySelector("audio")?.readyState>=3'))break;
      await sleep(100);
    }
    await evaluate('document.querySelector("audio").currentTime=12;return true');
    app=spawn(path.join(bin,'daleplay-desktop.exe'),['--seconds','10','--check-connector'],{env,windowsHide:true,stdio:'ignore'});
    await sleep(850);
    await send('Addon:Install',{path:path.join(dir,'addon'),temporary:true});
    for(let i=0;i<40;i++){
      if(await evaluate('const a=document.querySelector("audio");return a.paused && Math.abs(a.currentTime-37)<.1')){
        console.log('PASS Firefox temporal, Native Messaging, reproducción, pausa y salto a 37 s');
        await send('Marionette:Quit',{flags:['eForceQuit']}).catch(()=>{});
        return;
      }
      await sleep(150);
    }
    throw Error('Firefox no confirmó el salto');
  } finally {
    socket?.destroy();
    for(const child of [ff,server])if(child && child.exitCode===null)child.kill();
    if(app?.exitCode===null)await once(app,'exit');
  }
};
