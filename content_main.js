(function () {
  if (window.__tvDebug) console.log('[TV] content_main.js geladen');
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;

  // Vorschaubild des Modells. Meist das og:image der Seite - bei manchen
  // Modellen ist das aber nur Thingiverses allgemeines Werbebild
  // (ThingiverseOpenGraph.webp, beobachtet 29.11.2026). Dann das erste Bild
  // des Karussells, das ist das Titelbild. Ist auch das noch nicht geladen:
  // null - der Service Worker versucht es kurz darauf noch einmal.
  function getOgImage() {
    try {
      const og = document.querySelector('meta[property="og:image"], meta[name="og:image"]')?.content || null;
      if (og && !/ThingiverseOpenGraph/i.test(og)) return og;
      const titel = document.querySelector('img[alt^="Carousel image"]');
      return titel?.currentSrc || titel?.src || null;
    } catch { return null; }
  }

  XMLHttpRequest.prototype.open = function (method, url) {
    this.__tvUrl = typeof url === 'string' ? url : (url ? String(url) : '');

    // Für /download: URLs: Nach dem 302-Redirect die echte CDN-URL abgreifen
    if (this.__tvUrl.includes('thingiverse.com/download:')) {
      const xhr = this;
      xhr.addEventListener('readystatechange', function () {
        if (xhr.readyState === 2) { // HEADERS_RECEIVED – Redirect bereits gefolgt
          const cdnUrl = xhr.responseURL;
          if (cdnUrl && cdnUrl.includes('cdn.thingiverse.com')) {
            window.postMessage({ __tvDownload: true, url: cdnUrl, imageUrl: getOgImage() }, '*');
            // Kein abort() – sonst zeigt Thingiverse einen Fehler an
          }
        }
      });
    }

    return origOpen.apply(this, arguments);
  };

  const mediaExtensions = /\.(jpg|jpeg|png|gif|webp|svg|bmp|tiff|mp4|webm|mov)$/i;

  function tryInterceptCdnUrl(url) {
    if (!url || !url.includes('cdn.thingiverse.com')) return;
    const filename = url.split('/').pop().split('?')[0];
    if (!filename || mediaExtensions.test(filename)) return;
    if (window.__tvDebug) console.log('[TV] intercept:', filename);
    window.postMessage({ __tvDownload: true, url, imageUrl: getOgImage() }, '*');
  }

  XMLHttpRequest.prototype.send = function () {
    tryInterceptCdnUrl(this.__tvUrl || '');
    return origSend.apply(this, arguments);
  };

  // Einzelne Datei ueber den Pfeil neben dem Objekt (Stand 29.11.2026): Die
  // Seite fragt erst per XHR thingiverse.com/download:<nr> an - das scheitert
  // im Browser an der Weiterleitung auf das CDN, der Haken oben greift also
  // nicht mehr. Danach klickt sie einen Link auf genau diese Adresse, mit dem
  // Dateinamen im download-Attribut. Diesen Klick fangen wir ab wie bei
  // MakerWorld und Printables (content_dl_main.js): Die Erweiterung holt die
  // Datei selbst, ihr folgt sie der Weiterleitung ohne Sperre. Bestaetigt die
  // Erweiterung nicht rechtzeitig, laeuft der Klick doch normal.
  const DOWNLOAD_LINK = /^https:\/\/www\.thingiverse\.com\/download:\d+/i;
  const ACK_TIMEOUT_MS = 3000;
  const origClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    const href = this.href || '';
    if (!DOWNLOAD_LINK.test(href)) return origClick.apply(this, arguments);
    const anchor = this;
    const id = 'tv-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
    let entschieden = false;
    const fallback = setTimeout(() => {
      if (entschieden) return;
      entschieden = true;
      window.removeEventListener('message', onAck);
      console.warn('[3D Model Downloader & Organizer] Keine Rückmeldung der Erweiterung – '
                 + 'der Download läuft normal über den Browser.', href);
      origClick.call(anchor);
    }, ACK_TIMEOUT_MS);
    function onAck(ev) {
      if (ev.source !== window || !ev.data || ev.data.__tvAck !== id || entschieden) return;
      entschieden = true;
      clearTimeout(fallback);
      window.removeEventListener('message', onAck);
      // ok: false heisst "Pause" - dann laeuft der Download wie ohne uns.
      if (!ev.data.ok) origClick.call(anchor);
    }
    window.addEventListener('message', onAck);
    window.postMessage({ __tvDownload: true, id, url: href, dateiname: this.download || '',
                         imageUrl: getOgImage() }, '*');
  };

  const origFetch = window.fetch;
  window.fetch = function(...args) {
    try {
      const url = typeof args[0] === 'string' ? args[0] : (args[0] instanceof Request ? args[0].url : '');
      tryInterceptCdnUrl(url);
    } catch {}
    return origFetch.apply(this, args);
  };
})();
