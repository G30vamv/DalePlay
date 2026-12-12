// Prueba opcional con reloj real y servidor propio, sin ventanas.
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const assert = require('node:assert/strict');
const { setTimeout: sleep } = require('node:timers/promises');
const { createInterface } = require('node:readline');
const path = require('node:path');
const fs = require('node:fs/promises');

async function main() {
  const directory = await fs.mkdtemp(path.resolve('target/duration-'));
  const filename = process.platform === 'win32' ? 'daleplay.exe' : 'daleplay';
  const executable = path.join(directory, filename);
  await fs.copyFile(path.resolve('target/debug', filename), executable);
  const server = spawn(executable, {
    env: { ...process.env, DALEPLAY_BIND: '127.0.0.1:0' }, windowsHide: true
  });
  try {
    const [line] = await once(createInterface({ input: server.stdout }), 'line', { signal: AbortSignal.timeout(10000) });
    const address = line.split('http://')[1];
    const media = 'duration';
    async function open(request) {
      const socket = new WebSocket('ws://' + address + '/room');
      await once(socket, 'open');
      const first = once(socket, 'message');
      socket.send(JSON.stringify({ media, ...request }));
      const reply = JSON.parse((await first)[0].data);
      return { socket, reply };
    }
    const create = { type: 'create', playback: { position: 37, paused: true } };
    const empty = await open(create);
    assert.equal(empty.reply.type, 'joined');
    empty.socket.close();
    await once(empty.socket, 'close');
    const host = await open(create);
    const guest = await open({ type: 'join', code: host.reply.code });
    assert.equal(guest.reply.type, 'joined');
    let latest;
    guest.socket.onmessage = e => { latest = JSON.parse(e.data); };
    const start = Date.now();
    const pause = Number(process.argv[2] ?? 905);
    for (let i = 0; i < pause; i += 10) {
      await sleep(Math.min(10, pause - i) * 1000);
      for (const peer of [host, guest]) peer.socket.send('{"type":"ping"}');
      assert.equal(latest.host_online, true);
      assert.deepEqual(latest.playback, create.playback);
    }
    console.log('PASS pausa real', pause, 's');
    host.socket.close();
    guest.socket.close();
    if (process.argv.includes('--day')) {
      await sleep(Math.max(0, start + 86410000 - Date.now()));
      const result = await open({ type: 'join', code: empty.reply.code });
      assert.equal(result.reply.message, 'No se encontró la sala.');
      console.log('PASS sala vacía tras 24 h');
    }
  } finally {
    if (server.pid && server.exitCode === null && server.signalCode === null) {
      const done = once(server, 'exit');
      server.kill();
      await done;
    }
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 5 });
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
