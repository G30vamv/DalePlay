(() => {
  const invoke = window.__TAURI__?.core.invoke;
  if (!invoke) return;
  const get = id => document.getElementById(id);
  const choice = get('browser');
  let browsers = [];
  const progress = text => { get('progress').textContent = text; };
  let generation = 0;
  async function select() {
    const revision = ++generation;
    get('install').hidden = true;
    get('prepare').textContent = 'Instalación manual';
    const name = choice.value;
    get('register').hidden = true;
    const store = name && await invoke('store_available',{name}).catch(()=>false);
    if (revision !== generation) return;
    get('register').hidden = !store;
    const firefox = name === 'Firefox';
    get('location').hidden = true;
    get('prepare').disabled = !name;
    get('prepare').hidden = false;
    get('open-browser').hidden = !browsers.includes(name);
    get('steps').textContent = !name ? 'Elige un navegador para continuar.' : firefox
      ? 'En about:debugging#/runtime/this-firefox, pulsa «Cargar complemento temporal» y elige manifest.json. Deberás repetirlo al reiniciar Firefox.'
      : 'En Extensiones activa el modo de desarrollador, pulsa «Cargar descomprimida» y selecciona la carpeta preparada. El navegador requiere tu confirmación.';
    progress('');
    if (!browsers.includes(name) || firefox) return;
    const automatic = await invoke('automatic_supported', { name }).catch(() => false);
    if (revision !== generation || !automatic) return;
    get('install').hidden = false;
    get('steps').textContent = 'DalePlay usará el perfil de la última ventana activa de ' + name + ' y abrirá una pestaña para instalar el conector. Si el navegador está cerrado, lo abrirá. El modo de desarrollador quedará activo en ese perfil.';
  }
  get('install').onclick = async () => {
    if (!choice.value) return;
    const controls = [choice, get('install'), get('register'), get('prepare'), get('installer').querySelector('.close')];
    for (const control of controls) control.disabled = true;
    get('installer').oncancel = event => event.preventDefault();
    progress('Instalando en ' + choice.value + '…');
    try {
      const result = await invoke('install', { name: choice.value });
      progress(result === 'installed'
        ? 'DalePlay instalado. Ya puedes abrir un video en este perfil.'
        : 'DalePlay Connector ya figura en este perfil. Comprueba que esté habilitado.');
    } catch {
      progress('No se pudo verificar la instalación. Atiende cualquier aviso del navegador y vuelve a intentarlo.');
    } finally {
      for (const control of controls) control.disabled = false;
      get('installer').oncancel = null;
    }
  };
  choice.onchange = select;
  get('setup').hidden = false;
  get('choose-browser').hidden = false;
  get('choose-browser').onclick = () => get('guide').showModal();
  get('guide-install').onclick = () => { get('guide').close(); get('setup').click(); };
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
    await select();
    get('installer').showModal();
  };
  get('register').onclick = async () => {
    const name = choice.value;
    choice.disabled = get('register').disabled = true;
    try {
      await invoke('register_store', { name });
      progress('Aplicación vinculada. Abre el panel del conector en tu navegador.');
    } catch {
      progress('No se pudo vincular. Comprueba que esta versión admite la tienda seleccionada y que DalePlay no está abierto dos veces.');
    } finally { choice.disabled = get('register').disabled = false; }
  };
  get('prepare').onclick = async () => {
    const name = choice.value;
    if (!name) return;
    ++generation;
    progress('');
    get('install').hidden = true;
    choice.disabled = get('prepare').disabled = true;
    try {
      get('folder').value = await invoke('prepare', { name });
      get('location').hidden = false;
      get('prepare').hidden = true;
      get('steps').textContent = name === 'Firefox'
        ? 'En about:debugging abre Este Firefox y carga manifest.json como complemento temporal.'
        : 'En Extensiones activa el modo de desarrollador y carga la carpeta sin comprimir.';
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
