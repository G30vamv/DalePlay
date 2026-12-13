const { chromium } = require('playwright');
const assert = require('node:assert/strict');

async function verify() {
  // Relanzar el mismo perfil, sin --load-extension ni un host de prueba.
  const ctx = await chromium.launchPersistentContext(process.argv[2], {
    headless: true, channel:'chromium', ignoreDefaultArgs:['--disable-extensions'],
    args:['--disable-gpu','--mute-audio','--disable-background-networking']
  });
  try {
    const worker = ctx.serviceWorkers().find(w => w.url().endsWith('/worker.js')) ||
      await ctx.waitForEvent('serviceworker', {timeout:6000});
    assert.equal(new URL(worker.url()).hostname,'bohoekagghnhfppfkiffjnehlogbdjek');
    const result = await worker.evaluate(async () => chrome.runtime.sendNativeMessage('app.daleplay.connector', {
      v:1, sample:1, ack:0, paused:true, position:0, localSeek:0, localToggle:0, media:'http://127.0.0.1:3190/'
    }));
    assert.equal(result.action,'idle');
    console.log('PASS reinicio del perfil, ID estable y arranque de la app por Native Messaging');
  } finally { await ctx.close(); }
}
verify().catch(error=>{console.error(error.message); process.exitCode=1;});
