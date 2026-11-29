// Prüfung: Hat die Erweiterung alles, was sie braucht?
//
// Gemeinsam für die Einstellungen (Bereich "Prüfung") und das Popup.
//
// Websitezugriff: Chrome lässt Nutzer einer Erweiterung den Zugriff auf
// Websites entziehen ("Websitezugriff: Bei Klick" oder "Auf bestimmten
// Websites"). Dann laufen auf der Plattform die Abfangpunkte nicht, und
// Downloads landen still im normalen Download-Ordner - ohne jede Meldung.
// chrome.permissions.contains() sagt, ob der Zugriff gerade wirklich erteilt
// ist. Die Adressen je Plattform entsprechen host_permissions im Manifest.

const PLATTFORM_ZUGRIFF = [
  { name: 'MakerWorld', origins: ['https://makerworld.com/*', 'https://*.makerworld.com/*',
                                  'https://*.bambulab.com/*', 'https://*.bblmw.com/*'] },
  { name: 'Printables', origins: ['https://printables.com/*', 'https://*.printables.com/*',
                                  'https://*.prusa3d.com/*'] },
  { name: 'Thingiverse', origins: ['https://www.thingiverse.com/*', 'https://*.thingiverse.com/*',
                                   'https://cdn.thingiverse.com/*'] },
  { name: 'Cults3D', origins: ['https://cults3d.com/*', 'https://*.cults3d.com/*'] }
];

// [{ name, ok }] je Plattform.
async function websiteZugriff() {
  return Promise.all(PLATTFORM_ZUGRIFF.map(async (p) => {
    let ok = false;
    try { ok = await chrome.permissions.contains({ origins: p.origins }); } catch { /* dann eben nein */ }
    return { name: p.name, ok };
  }));
}

// Namen der Plattformen ohne Zugriff - leer, wenn alles passt.
async function fehlenderZugriff() {
  return (await websiteZugriff()).filter((p) => !p.ok).map((p) => p.name);
}
