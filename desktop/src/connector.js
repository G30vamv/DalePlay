(() => {
  const room = window.browserRoom;
  const indicator = document.getElementById('tab-state');
  function connection(kind, message) {
    if (indicator.textContent === message) return;
    indicator.hidden = false;
    indicator.dataset.state = kind;
    indicator.textContent = message;
  }
  connection('off','Sin pestaña conectada · Abre un video y pulsa «Conectar pestaña» en la extensión.');
  let confirmedSession;
  const panel = document.createElement('section');
  panel.id = 'preview';
  panel.hidden = true;
  panel.innerHTML = `<h2>En el navegador</h2>
    <p role="status"></p>
    <fieldset disabled><legend>Reproducción</legend>
    <button id="preview-toggle">Reproducir</button>
    <label>Posición en segundos<input id="preview-position" type="number" min="0" step="0.1"></label>
    <button id="preview-seek">Ir a la posición</button></fieldset>
    <button id="detach">Desconectar pestaña</button>`;
  document.querySelector('video').after(panel);
  const status = panel.querySelector('p');
  const toggle = panel.querySelector('#preview-toggle');
  const seek = panel.querySelector('#preview-seek');
  const input = panel.querySelector('input');
  const invoke = input => window.__TAURI__.core.invoke('connector_control', { input });
  let state, polling = false, serial = 0, pending, queued, lastReport, request, closing, held;
  const now = () => performance.now();
  const read = () => ({ position: state.position, paused: state.paused });

  // Una sola orden en tránsito. Combinar los cambios recibidos antes de la confirmación.
  function apply(change) {
    if (!state || closing || state.loading || queued?.action === "navigate") return;
    queued ??= {};
    if (change.paused != null) queued.paused = change.paused;
    if (Number.isFinite(change.position) && change.position >= 0 &&
        change.position <= (state.duration ?? 604800)) queued.position = change.position;
    if (!Object.keys(queued).length) queued = null;
  }
  let mismatch, started, advancing;
  function checkSync(paused, position) {
    const drift = state.position - position;
    const error = state.paused !== paused ? (paused ? 'pause' : 'play') :
      Math.abs(drift) > 1.5 ? 'drift' : null;
    if (!error || state.seeking || mismatch !== error) {
      mismatch = state.seeking ? null : error;
      started = now();
    } else if (now() - started > 4000) window.syncDiagnostics?.record(error, drift);
  }
  function follow({ paused, position }, shared) {
    if (state.ad || state.loading) return;
    if (request && shared && now() < request.until &&
        ((request.paused != null && request.paused !== paused) ||
         (request.position != null && Math.abs(position - request.position) > 1.5))) return;
    request = null;
    checkSync(paused,position);
    const target = {};
    if (paused !== (queued?.paused ?? pending?.paused ?? state.paused)) target.paused = paused;
    const current = queued?.position ?? pending?.position ?? state.position;
    const repeated = paused && state.paused && held != null && Math.abs(position - held) < .01;
    if (!repeated && !state.seeking && Math.abs(position - current) > (paused ? .12 : .55)) {
      target.position = position;
    }
    held = paused && !state.seeking ? position : null;
    apply(target);
  }
  function navigate(page) {
    if (!closing) queued = { action:"navigate", page };
  }
  function cancel() {
    closing = true;
    request = queued = null;
  }
  function control(change) {
    if (room.isGuest() && room.canControl()) request = { ...change, until: now() + 1800 };
    room.control(change);
  }
  toggle.onclick = () => control({ paused: !state.paused });
  seek.onclick = () => {
    if (Number.isFinite(input.valueAsNumber) && input.reportValidity()) control({ position: input.valueAsNumber });
  };
  panel.querySelector('#detach').onclick = cancel;
  function reset() {
    confirmedSession = null;
    advancing = null;
    mismatch = null;
    panel.hidden = true;
    state = pending = queued = request = lastReport = held = null;
    closing = false;
    room.detach();
  }
  function update(next) {
    if (state && state.session !== next?.session) reset();
    if (!next) {
      connection('off','Sin pestaña conectada · Abre un video y pulsa «Conectar pestaña» en la extensión.');
      return;
    }
    if (!state) {
      if (!room.attach({ read, apply, follow, cancel, navigate, browser:next.browser, page:next.page, site:next.site }, next.media, next.code)) {
        connection('error','Termina la sesión actual para conectar la pestaña.');
        return;
      }
      input.value = '';
      panel.hidden = false;
    }
    let previous = state;
    state = next;
    connection('on', '✓ Pestaña conectada' + (next.browser ? ' · ' + next.browser : '') +
      (next.loading ? ' · Buscando el siguiente video…' : ''));
    if (previous && (previous.epoch !== next.epoch || previous.loading !== next.loading || previous.media !== next.media)) {
      mismatch = null;
      pending = request = lastReport = held = null;
      if (queued?.action !== "navigate") queued = null;
      if (!next.loading || !previous.loading) room.updateEpisode(next);
      if (advancing && !next.loading) {
        if (next.page === advancing && next.paused && !closing) apply({paused:false});
        advancing = null;
      }
      previous = null;
    }
    const confirmed = pending && next.ack === pending.id;
    if (next.blocked && !previous?.blocked) window.syncDiagnostics?.record('blocked');
    if (pending && !confirmed && !next.ad && !next.loading && !pending.reported && now()-pending.sent > 6000) {
      pending.reported = true;
      window.syncDiagnostics?.record(pending.position != null ? 'seek' : pending.paused ? 'pause' : 'play',
        pending.position != null ? next.position - pending.position : 0);
    }
    if (confirmed) pending = null;
    if (!closing && !pending && !queued && !advancing && next.nextPage && room.advance(next.nextPage)) {
      advancing = next.nextPage;
    }
    if (request && request.until <= now()) request = null;
    if (!closing && !next.loading && previous && previous.sample !== next.sample) {
      if (room.isGuest()) {
        const change = {};
        if (next.localSeek !== previous.localSeek) {
          held = null;
          change.position = next.position;
        }
        if (next.localToggle !== previous.localToggle && !next.seeking) change.paused = next.paused;
        if (Object.keys(change).length) control(change);
      } else if (!next.seeking) {
        const expected = lastReport && lastReport.position + (lastReport.paused ? 0 : (now() - lastReport.time) / 1000);
        if (confirmed || !lastReport || lastReport.paused !== next.paused ||
            next.localSeek !== previous.localSeek || Math.abs(next.position - expected) > .35) {
          lastReport = { ...read(), time: now() };
          room.report();
        }
      }
    }
    input.max = String(next.duration ?? 604800);
    panel.querySelector('fieldset').disabled = Boolean(next.loading || next.ad || closing || pending || queued || request || !room.canControl());
    status.textContent = next.loading ? "Esperando el siguiente video…" : next.ad ? "Esperando a que termine el anuncio." : next.blocked ? 'Pulsa reproducir en el navegador para autorizarlo.' :
      (next.seeking ? 'Buscando' : next.paused ? 'En pausa' : 'Reproduciendo') + ' · ' + next.position.toFixed(1) + ' s';
    toggle.textContent = next.paused ? 'Reproducir' : 'Pausar';
    panel.dispatchEvent(new CustomEvent('snapshot', { detail: next }));
  }
  setInterval(async () => {
    if (polling) return;
    polling = true;
    try {
      update(await invoke(null));
      if (state && !closing && confirmedSession !== state.session) {
        await invoke({session:state.session,action:'ready'});
        confirmedSession = state.session;
      }
      if (state && (closing || (!state.ad && !pending && queued)) && pending?.action !== "detach") {
        const command = { session: state.session, id: ++serial, action: closing ? 'detach' : 'sync', ...queued };
        queued = null;
        await invoke(command);
        if (command.action !== "navigate") pending = {...command,sent:now()};
      }
    } catch {
      window.syncDiagnostics?.record('connector');
      connection('error','No se pudo contactar con el conector. Cierra otras copias de DalePlay y vuelve a conectar.');
      status.textContent = 'No se pudo consultar el conector.';
    } finally { polling = false; }
  }, 70);
})();
