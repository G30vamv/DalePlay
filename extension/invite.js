function openInvitation() {
  if (location.origin + location.pathname === chrome.runtime.getManifest().homepage_url &&
      location.hash.startsWith('#daleplay=')) {
    chrome.runtime.sendMessage({ type: 'invitation', url: location.href }).catch(() => {});
  }
}

openInvitation();
window.addEventListener('hashchange', openInvitation);
