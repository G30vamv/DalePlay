function openInvitation() {
  if (location.origin + location.pathname === chrome.runtime.getManifest().homepage_url &&
      location.hash.startsWith('#daleplay=')) {
    const url = location.href;
    chrome.runtime.sendMessage({ type: 'invitation', url }).then(result => {
      if (result?.accepted && location.href === url) history.replaceState(history.state, '', location.pathname);
      if (!result?.origin) return;
      const notice = document.createElement('p');
      notice.textContent = 'Abre la extensión DalePlay para autorizar ' + result.origin;
      document.body.prepend(notice);
    }).catch(() => {});
  }
}

openInvitation();
window.addEventListener('hashchange', openInvitation);
