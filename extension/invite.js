function openInvitation() {
  if (location.origin + location.pathname === chrome.runtime.getManifest().homepage_url &&
      /^#(?:daleplay|s|d|m)=/.test(location.hash)) {
    const url = location.href;
    chrome.runtime.sendMessage({ type: 'invitation', url }).then(result => {
      if (result?.accepted && location.href === url) history.replaceState(history.state, '', location.pathname);
      if (!result?.origin && !result?.manual && !result?.error) return;
      const notice = document.createElement('p');
      notice.textContent = result.error || (result.manual
        ? 'Abre el mismo video en otra pestaña y pulsa Unirme en DalePlay. El código estará listo durante 10 minutos.'
        : 'Abre la extensión DalePlay para autorizar ' + result.origin);
      document.body.prepend(notice);
    }).catch(() => {});
  }
}

openInvitation();
window.addEventListener('hashchange', openInvitation);
