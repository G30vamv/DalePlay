const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const writes = [], sent = [], events = {};
let now = 0, receive, position = 0, ad = false, monitor;
const player = {
  currentSrc: 'demo', paused: false, isConnected: true, readyState: 4, duration: 180,
  getBoundingClientRect() { return { width: 100, height: 100 }; },
  get currentTime() { return position; },
  set currentTime(value) { writes.push(value); position = value; this.seeking = true; },
  pause() { this.paused = true; },
};
vm.runInNewContext(fs.readFileSync('extension/player.js', 'utf8'), {
  location: { hostname: 'www.youtube.com' },
  document: {
    addEventListener(type, fn) { events[type] = fn; },
    querySelectorAll: () => [player], querySelector: () => ad,
  },
  chrome: { runtime: {
    onMessage: { addListener(fn) { receive = fn; } },
    async sendMessage(message) { sent.push(message.playback); }
  } },
  performance: { now: () => now }, navigator: { userActivation: { isActive: true } },
  clearTimeout, clearInterval, setInterval(fn) { monitor = fn; }
});
function send(type, fields) {
  let result;
  receive({ type, ...fields }, {}, value => { result = value; });
  return result;
}
send('select_player');
send('set_role', { role: 'guest' });
function sync(position, paused = false) {
  return send('apply_playback', { playback: { position, paused } });
}
for (now = 0; now <= 12000; now += 2000) sync(60 + now / 1000);
assert.deepEqual(writes, [60]);
sync(76);
sync(40, true);
assert.deepEqual(writes, [60, 76, 40]);
assert.ok(player.paused);
ad = true;
assert.ok(sync(44, true).ad);
assert.equal(position, 40);
ad = false;
sync(46, true);
assert.equal(position, 46);
player.seeking = false;
position = 45.1;
events.seeked({ target: player, type: 'seeked', isTrusted: true });
for (let i = 0; i < 4; i++) sync(46, true);
assert.equal(writes.length, 4, 'No repetir un salto redondeado en pausa');
assert.equal(sent.length, 0, 'No reenviar la corrección como orden local');
position = 46;
send('set_role', { role: 'host' });
ad = true;
position = 2;
monitor();
events.playing({ target: player });
assert.equal(sent.at(-1).position, 46);
assert.ok(sent.at(-1).paused);
ad = false;
position = 47;
player.paused = false;
monitor();
assert.equal(sent.at(-1).position, 47);
assert.ok(!sent.at(-1).paused);
console.log('PASS — salto de 12 s sin reinicio y anuncios simulados de ambos roles.');

{
  const box = () => ({ left: 0, top: 0, width: 854, height: 480 });
  const clip = { ...player, tagName: 'VIDEO', duration: 20, paused: false, ended: false, getBoundingClientRect: box };
  const movie = { ...clip, duration: 6187, paused: true };
  let candidates = [clip], overlay = true, handler;
  vm.runInNewContext(fs.readFileSync('extension/player.js', 'utf8'), {
    innerWidth: 854, innerHeight: 480, location: { hostname: 'example.test' },
    document: { addEventListener() {}, querySelectorAll(selector) {
      if (selector === 'iframe[src]') return overlay ? [{ getBoundingClientRect: box }] : [];
      return candidates;
    } },
    chrome: { runtime: { onMessage: { addListener(fn) { handler = fn; } } } },
    clearTimeout, clearInterval
  });
  function select() {
    let result;
    handler({ type: 'select_player' }, {}, value => { result = value; });
    return result;
  }
  assert.ok(select().error);
  overlay = false;
  assert.equal(select().playback.paused, false);
  candidates.push(movie);
  assert.equal(select().playback.paused, true);
  console.log('PASS — clip superpuesto, video breve independiente y película en pausa.');
}

{
  const media = Object.assign(new EventTarget(), {
    paused: false, readyState: 4, currentTime: 3, duration: 90, isConnected: true,
    async play() { this.paused = false; }, pause() { this.paused = true; }
  });
  let control, disconnect, report, state, advertising = false;
  const port = {
    onMessage: { addListener(fn) { control = fn; } },
    onDisconnect: { addListener(fn) { disconnect = fn; } },
    postMessage(packet) { state = packet; }
  };
  vm.runInNewContext(fs.readFileSync('connector/player.js', 'utf8'), {
    dalePlayCandidate:media, location:{hostname:'www.youtube.com'},
    document: Object.assign(new EventTarget(), { querySelector: () => advertising }),
    window: new EventTarget(), chrome: { runtime: { connect: () => port } },
    setTimeout(fn) { report = fn; }, clearTimeout
  });
  for (const pause of [false, true]) {
    control({ v: 1, action: 'seek', position: pause ? 13 : 42 });
    media.seeking = true;
    media.pause();
    report();
    assert.equal(state.paused, false);
    if (pause) control({ v: 1, action: 'pause' });
    media.seeking = false;
    media.dispatchEvent(new Event('seeked'));
    assert.equal(media.paused, pause);
  }
  advertising = true;
  control({v:1,action:'sync',id:5,position:21,paused:false});
  report();
  assert.equal(state.ad,true);
  assert.equal(media.currentTime,13);
  assert.equal(media.paused,true);
  advertising = false;
  control({v:1,action:'idle'});
  report();
  assert.equal(state.ack,5);
  assert.equal(media.currentTime,21);
  assert.equal(media.paused,false);
  disconnect();
  console.log('PASS — conector simulado, reanudación tras salto y pausa explícita durante la carga.');
}
