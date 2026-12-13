(() => {
  document.getElementById('server').selectedIndex = 1;
  const sample = new Uint8Array(8044).fill(128);
  const header = new DataView(sample.buffer);
  for (const [offset, text] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']]) {
    for (let i = 0; i < text.length; i++) sample[offset + i] = text.charCodeAt(i);
  }
  for (const [offset, value] of [[4,8036],[16,16],[20,65537],[24,8000],[28,8000],[32,524289],[40,8000]]) {
    header.setUint32(offset, value, true);
  }
  const selection = new DataTransfer();
  selection.items.add(new File([sample], 'test.wav', { type: 'audio/wav' }));
  const file = document.getElementById('file');
  file.files = selection.files;
  file.dispatchEvent(new Event('change'));
  const get = id => document.getElementById(id);
  let code, resumed = false;
  const timer = setInterval(() => {
    if (!code && !get('create').disabled && !get('home').hidden) get('create').click();
    if (get('share').value.length !== 36) return;
    if (!code) {
      code = get('share').value;
      get('host-only').click();
      get('leave').click();
      if (!get('recovery').hidden) {
        resumed = true;
        get('resume-room').click();
      }
      return;
    }
    if (resumed && code === get('share').value && get('host-only').checked) {
      clearInterval(timer);
      get('leave').click();
      get('forget-room').click();
      if (get('recovery').hidden) window.__TAURI__.core.invoke('room_checked');
    }
  }, 100);
})();
