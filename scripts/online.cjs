const fs = require('node:fs');
const path = require('node:path');

const server = new URL(process.argv[2]);
if (server.protocol !== 'https:' || server.href !== server.origin + '/') {
  throw new Error('Usa el origen HTTPS del servidor, sin credenciales, rutas ni parámetros.');
}

const root = path.resolve(__dirname, '..');
const source = path.join(root, 'extension');
const base = process.env.DALEPLAY_BUILD_DIR || path.join(root, 'target');
const output = path.join(base, 'extension-online');
const manifest = require('../extension/manifest.json');
const match = 'https://' + server.hostname + '/*';
manifest.homepage_url = server.href;
manifest.host_permissions = [match, 'https://www.youtube.com/*'];
manifest.content_scripts[0].matches = [match];
manifest.description = 'Sincroniza la reproducción en salas privadas de ' + server.host;

fs.mkdirSync(output, { recursive: true });
for (const file of ['media.js', 'invite.js', 'player.js', 'worker.js', 'popup.html', 'popup.js', 'popup.css']) {
  fs.copyFileSync(path.join(source, file), path.join(output, file));
}
fs.writeFileSync(path.join(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

const firefox = path.join(base, 'extension-firefox');
fs.mkdirSync(firefox, { recursive: true });
delete manifest.minimum_chrome_version;
manifest.background = { scripts: ['media.js', 'worker.js'] };
manifest.browser_specific_settings = { gecko: {
  id: '{d741f14f-6f77-4d6f-9951-35be3fbf620a}', strict_min_version: '128.0'
} };
for (const file of ['media.js', 'invite.js', 'player.js', 'worker.js', 'popup.html', 'popup.js', 'popup.css']) {
  const text = fs.readFileSync(path.join(output, file), 'utf8');
  fs.writeFileSync(path.join(firefox, file), file.endsWith('.js') ? text.replaceAll('chrome.', 'browser.') : text);
}
fs.writeFileSync(path.join(firefox, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log('Extensiones Chromium y Firefox · ' + server.origin);
