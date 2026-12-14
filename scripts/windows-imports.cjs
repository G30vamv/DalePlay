// Inspect the PE32+ import directory, not strings embedded in the UI or installer.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const data = fs.readFileSync(process.argv[2]);
function inspect(base) {
  const file = data.subarray(base);
  if (file.length < 64 || file.readUInt16LE() !== 0x5a4d) return;
  const pe = file.readUInt32LE(60);
  if (pe+144 > file.length || file.readUInt32LE(pe) !== 0x4550 ||
      file.readUInt16LE(pe+4) !== 0x8664 || file.readUInt16LE(pe+24) !== 0x20b) return;
  const sections = [];
  for (let i=0; i<file.readUInt16LE(pe+6); i++) {
    const offset = pe+24+file.readUInt16LE(pe+20)+40*i;
    sections.push({address:file.readUInt32LE(offset+12),size:file.readUInt32LE(offset+16),
      raw:file.readUInt32LE(offset+20)});
  }
  function resolve(address) {
    const section = sections.find(s => address>=s.address && address-s.address<s.size);
    assert.ok(section,'Importación fuera de las secciones del ejecutable');
    return section.raw+address-section.address;
  }
  const names = new Set();
  for (let i=resolve(file.readUInt32LE(pe+24+120));file.readUInt32LE(i+12);i+=20) {
    const start = resolve(file.readUInt32LE(i+12));
    const end = file.indexOf(0,start);
    assert.ok(end>start && end-start<256);
    names.add(file.toString('ascii',start,end).toLowerCase());
  }
  assert.ok(names.has('kernel32.dll'));
  assert.ok(!names.has('libunwind.dll'),'Recompila con libunwind estática');
  assert.ok(![...names].some(name=>/^(vcruntime|msvcp)\d/.test(name)),
    'Recompila con el entorno de Visual C++ estático');
  return names;
}
const app = inspect(0);
assert.ok(app);
let host;
for (let i=1;(i=data.indexOf('MZ',i))>=0;i++) {
  const imports = inspect(i);
  if (!imports) continue;
  assert.ok(!host && !imports.has('webview2loader.dll'));
  host=imports;
}
assert.ok(host,'No se encontró el auxiliar de Native Messaging');
for (const name of app) console.log(name);
