const fs = require('node:fs');
const path = require('node:path');

function prepareConnector(destination, target = 'local') {
  const root = path.resolve(__dirname, '..');
  const manifest = structuredClone(require('../connector/manifest.json'));
  if (!['local','chrome','edge','firefox'].includes(target)) throw Error('Navegador desconocido');
  if (target !== 'local') delete manifest.key;
  if (target === 'firefox') {
    delete manifest.minimum_chrome_version;
    manifest.background = {scripts:['media.js','worker.js']};
    manifest.browser_specific_settings = {gecko:{
      id:'connector@daleplay.app', strict_min_version:'142.0',
      data_collection_permissions:{required:['browsingActivity','websiteActivity','websiteContent']}
    }};
  }
  fs.mkdirSync(destination,{recursive:true});
  for (const file of ['player.js','popup.html','popup.js','probe.js','worker.js',...Object.values(manifest.icons)]) {
    fs.copyFileSync(path.join(root,'connector',file),path.join(destination,file));
  }
  // Exclude the old standalone extension's socket and tab-selection code.
  const media = fs.readFileSync(path.join(root,'extension/media.js'),'utf8');
  const start = media.indexOf('  const data = lookup ?');
  const end = media.indexOf('  const packet = decode(data);');
  const stop = media.indexOf('function toPlayer(');
  if (!(start > 0 && end > start && stop > end)) throw Error('Revisar media.js');
  fs.writeFileSync(path.join(destination,'media.js'),media.slice(0,start) +
    '  const data = await lookup(id);\n' + media.slice(end,stop));
  fs.writeFileSync(path.join(destination,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
}
module.exports = prepareConnector;
if (require.main === module) prepareConnector(process.argv[2] || path.resolve(__dirname, '../target/connector-local'), process.argv[3]);
