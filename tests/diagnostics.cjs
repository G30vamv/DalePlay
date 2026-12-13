const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {randomUUID} = require('node:crypto');
const {setTimeout:sleep} = require('node:timers/promises');

async function main(){
  const online = process.argv.includes('--online');
  const url = online ? 'wss://daleplay-ny15.onrender.com/diagnostics' : 'ws://127.0.0.1:3197/diagnostics';
  const server = !online && spawn('target/debug/daleplay',[],{env:{...process.env,DALEPLAY_BIND:'127.0.0.1:3197'},windowsHide:true});
  let output='';
  async function send(report){
    const socket = new WebSocket(url);
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{socket.close();reject(Error('timeout'));},15000);
      socket.onopen=()=>socket.send(JSON.stringify(report));
      socket.onmessage=e=>{clearTimeout(timer);socket.close();resolve(e.data)};
      socket.onclose=()=>{clearTimeout(timer);resolve(null)};
      socket.onerror=e=>{clearTimeout(timer);reject(Error(e.message+' '+(report.url?'invalid':'valid')))};
    });
  }
  try {
    if(server) {
      server.stdout.on('data',data=>output+=data);
      await once(server.stdout,'data',{signal:AbortSignal.timeout(5000)});
    }
    const report={id:randomUUID().replaceAll('-',''),version:'0.3.1',site:'demo',browser:'Chromium',error:'drift',drift_ms:2345,rtt_ms:123};
    assert.equal(await send(report),'ok');
    assert.equal(await send(report),'ok');
    if(server){
      assert.equal(await send({...report,id:'1'.repeat(32),url:'https://example.org/private'}).catch(()=>null),null);
      await sleep(100);
      assert.equal(output.split('daleplay_sync_error').length,2);
      assert.ok(!output.includes(report.id) && !output.includes('private'));
    }
    console.log('PASS reporte sintético y confirmación del reintento');
  } finally { if(server)server.kill(); }
}
main().catch(e=>{console.error(e);process.exitCode=1});
