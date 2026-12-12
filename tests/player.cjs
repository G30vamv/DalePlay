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
  performance: { now: () => now }, HTMLMediaElement: { HAVE_FUTURE_DATA: 3 },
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
