const fs = require('node:fs');
const path = require('node:path');

const server = new URL(process.argv[2]);
if (server.protocol !== 'https:' || server.href !== server.origin + '/') {
  throw new Error('Usa el origen HTTPS del servidor, sin credenciales, rutas ni parámetros.');
}

const root = path.resolve(__dirname, '..');
const source = path.join(root, 'extension');
const output = path.join(root, 'target', 'extension-online');
const manifest = require('../extension/manifest.json');
const match = 'https://' + server.hostname + '/*';
manifest.homepage_url = server.href;
manifest.host_permissions = [match, 'https://www.youtube.com/*'];
manifest.content_scripts[0].matches = [match];
manifest.description = 'Sincroniza la reproducción en salas privadas de ' + server.host;

fs.mkdirSync(output, { recursive: true });
for (const file of ['invite.js', 'player.js', 'worker.js', 'popup.html', 'popup.js', 'popup.css']) {
  fs.copyFileSync(path.join(source, file), path.join(output, file));
}
fs.writeFileSync(path.join(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log('Extensión lista en target/extension-online para ' + server.origin);
