chrome.storage.local.get('debugMode', (r) => {
  if (r.debugMode) window.__tvDebug = true;
});

window.addEventListener('message', (event) => {
  if (event.source !== window || !event.data?.__tvDownload || !event.data.url) return;
  const url = event.data.url;
  if (!url.startsWith('https://cdn.thingiverse.com/') && !url.includes('thingiverse.com/download:')) return;
  const { id, dateiname } = event.data;
  try {
    chrome.runtime.sendMessage(
      { action: 'thingiverseIntercept', url, imageUrl: event.data.imageUrl || null, dateiname: dateiname || '' },
      (res) => {
        // Nur abgefangene Klicks (mit id) warten auf eine Antwort - ohne sie
        // startet die Seite den Download nach ihrer Frist selbst.
        if (!id || chrome.runtime.lastError || !res) return;
        window.postMessage({ __tvAck: id, ok: !!res.ok }, '*');
      }
    );
  } catch (e) {
    // Extension wurde neu geladen – Tab muss auch neu geladen werden
  }
});
