(() => {
  const invoke = window.__TAURI__?.core.invoke;
  if (!invoke) return;
  const get = id => document.getElementById(id);
  const choice = get('browser');
  let browsers = [];
  const progress = text => { get('progress').textContent = text; };
  function select() {
    const name = choice.value;
    const firefox = name === 'Firefox';
    get('location').hidden = true;
    get('prepare').disabled = !name;
    get('prepare').hidden = false;
    get('open-browser').hidden = !browsers.includes(name);
    get('steps').textContent = !name ? 'Elige un navegador para continuar.' : firefox
      ? 'En about:debugging#/runtime/this-firefox, pulsa «Cargar complemento temporal» y elige manifest.json. Deberás repetirlo al reiniciar Firefox.'
      : 'En Extensiones activa el modo de desarrollador, pulsa «Cargar descomprimida» y selecciona la carpeta preparada. El navegador requiere tu confirmación.';
    progress('');
  }
  choice.onchange = select;
  get('setup').hidden = false;
  get('setup').onclick = async () => {
    browsers = await invoke('detected').catch(() => []);
    const names = ['Chrome','Edge','Brave','Firefox','Chromium','Opera','Opera GX','Vivaldi'];
    choice.replaceChildren(new Option('Selecciona un navegador', ''));
    for (const name of [...browsers, ...names.filter(n => !browsers.includes(n))]) {
      choice.add(new Option(name + (browsers.includes(name) ? '' : ' · manual'), name));
    }
    choice.value = browsers.length === 1 ? browsers[0] : '';
    get('detected').textContent = browsers.length
      ? 'Detectados en tu equipo · ' + browsers.join(', ')
      : 'No se detectaron navegadores. Puedes preparar los archivos igualmente.';
    select();
    get('installer').showModal();
  };
  get('prepare').onclick = async () => {
    const name = choice.value;
    if (!name) return;
    choice.disabled = get('prepare').disabled = true;
    try {
      get('folder').value = await invoke('prepare', { name });
      get('location').hidden = false;
      get('prepare').hidden = true;
      progress('Archivos listos. Completa la instalación en el navegador.');
    } catch {
      progress('No se pudo preparar la extensión. Revisa el espacio y los permisos de la aplicación.');
    } finally {
      choice.disabled = get('prepare').disabled = false;
    }
  };
  get('copy-path').onclick = async () => {
    get('folder').select();
    try {
      await navigator.clipboard.writeText(get('folder').value);
      progress('Ruta copiada.');
    } catch { progress('Copia la ruta seleccionada.'); }
  };
  get('open-browser').onclick = async () => {
    try {
      const page = await invoke('open_browser', { name: choice.value });
      progress('Si el administrador no se abre, escribe ' + page + ' en la barra de direcciones.');
    } catch { progress('Abre el navegador manualmente y sigue los pasos indicados.'); }
  };
})();
