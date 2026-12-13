const {chromium} = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const out = 'target/store-art';
const icon = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="100%" height="100%"><rect x="8" y="8" width="112" height="112" rx="27" fill="#65e6a4"/><path d="M48 30L95 64L48 98Z" fill="#092b20"/></svg>';
async function render(){
  fs.mkdirSync(out,{recursive:true});
  const browser = await chromium.launch({channel:'chromium',args:['--disable-gpu']});
  try {
    const page = await browser.newPage();
    for(const size of [16,32,48,128,300]){
      await page.setViewportSize({width:size,height:size});
      await page.setContent('<style>body{margin:0}</style>'+icon);
      await page.screenshot({omitBackground:true,path:path.join(size===300?out:'connector',size+'.png')});
    }
    const image = fs.readFileSync("connector/128.png");
    fs.writeFileSync("desktop/icons/icon.png",image);
    const header=Buffer.from([0,0,1,0,1,0,128,128,0,0,1,0,32,0,0,0,0,0,22,0,0,0]);
    header.writeUInt32LE(image.length,14);
    fs.writeFileSync("desktop/icons/icon.ico",Buffer.concat([header,image]));
    await page.setViewportSize({width:440,height:280});
    await page.setContent(`<style>
    body{margin:0;background:radial-gradient(ellipse at 80% 110%,#1b6649,#081a15 70%);color:white;font:600 21px system-ui;display:grid;place-content:center;height:100vh;gap:32px}
    header{display:flex;align-items:center;gap:14px;font-size:39px;letter-spacing:-1px}
    svg{width:76px}small{display:block;font:500 17px system-ui;color:#c8d6d5;letter-spacing:2px}
    div{height:4px;border-radius:5px;background:linear-gradient(90deg,#6eeeb1 58%,#425955 58%)}div:before{content:'';display:block;width:14px;height:14px;background:white;border-radius:50%;transform:translate(-50%,-5px);margin-left:58%}
    </style><header>${icon}<span>DalePlay<small>CONNECTOR</small></span></header><div></div>Una pausa para todos.`);
    await page.screenshot({path:out+'/promo.png'});
  } finally {await browser.close();}
}
render().catch(e=>{console.error(e);process.exitCode=1});
