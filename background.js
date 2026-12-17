// ALLERERSTE Zeile: Erscheint sie nicht, startet der Worker gar nicht erst.
// Erscheint sie, bricht der Code danach ab.
console.log('=== SW GESTARTET ===');

importScripts('target_dir.js', 'pruefung.js');

// Fängt alles ab, was im Top-Level-Durchlauf unbehandelt hochkommt. Ohne das
// stirbt der Durchlauf still und es wird kein einziger Listener registriert.
self.addEventListener('error', (e) => {
  console.error('[SW] Unbehandelter Fehler:', e.message, e.filename, e.lineno);
});
self.addEventListener('unhandledrejection', (e) => {
  console.error('[SW] Unbehandelte Rejection:', e.reason);
});

let DEBUG = false;
let isPaused = false;

// Wird die Erweiterung entfernt, oeffnet Chrome ein kurzes, freiwilliges und
// anonymes Google-Formular: Warum? Mitgeschickt wird nur die Versionsnummer
// (vorausgefuelltes Feld), sonst nichts. Steht so auch in privacy.html.
const ABSCHIED_FORMULAR = 'https://docs.google.com/forms/d/e/1FAIpQLScizwBgKHEsnTlYsPQhrd9dpB7gEGQk5R0o8wIq5Xf3_NC37w/viewform?usp=pp_url&entry.398827603=';
try {
  chrome.runtime.setUninstallURL(ABSCHIED_FORMULAR + encodeURIComponent(chrome.runtime.getManifest().version))
    .catch(() => {});
} catch { /* nicht schlimm */ }

const supportedHosts = ['makerworld.com', 'printables.com', 'thingiverse.com', 'cults3d.com'];

function isSupportedUrl(url) {
  try { return supportedHosts.some(h => new URL(url).hostname.includes(h)); } catch { return false; }
}

function updateIconForTab(tabId) {
  if (isPaused) return;
  chrome.tabs.get(tabId, (tab) => {
    if (chrome.runtime.lastError) return;
    setActionIcon(isSupportedUrl(tab.url) ? 'green' : 'blue');
  });
}

// Abgesichert: Wirft einer dieser Aufrufe, darf das den restlichen Durchlauf
// nicht abbrechen – sonst werden die Listener darunter nie registriert.
try {
  chrome.storage.local.get('debugMode', (r) => {
    if (chrome.runtime.lastError) { console.error('[Init] local.get:', chrome.runtime.lastError.message); return; }
    DEBUG = !!r.debugMode;
  });
  chrome.storage.session.get('isPaused', (r) => {
    if (chrome.runtime.lastError) { console.error('[Init] session.get:', chrome.runtime.lastError.message); return; }
    isPaused = !!r.isPaused;
    if (isPaused) {
      setActionIcon('yellow');
    } else {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (tabs[0]) updateIconForTab(tabs[0].id);
        else setActionIcon('mint');
      });
    }
  });
} catch (err) {
  console.error('[Init] Speicherzugriff fehlgeschlagen:', err);
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && 'debugMode' in changes) DEBUG = !!changes.debugMode.newValue;
  if (area === 'session' && 'isPaused' in changes) {
    isPaused = !!changes.isPaused.newValue;
    if (isPaused) {
      setActionIcon('yellow');
    } else {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (tabs[0]) updateIconForTab(tabs[0].id);
        else setActionIcon('mint');
      });
    }
  }
});

// --- Keepalive -----------------------------------------------------------
// Liegt der Worker lange still, verliert Chrome die Service-Worker-Registrierung:
// auf chrome://serviceworker-internals steht die Registration dann ohne
// "Active worker" da, neue Versionen enden reihum als REDUNDANT und der Worker
// startet nie wieder – nicht mal bis zur ersten Zeile dieser Datei. Aus der
// Erweiterung heraus ist das nicht reparierbar, weil dann ja nichts von uns
// läuft; nur ein Browser-Neustart hilft. Also Prävention statt Reparatur.
// 0.5 = 30 s, das von Chrome erzwungene Minimum für installierte Erweiterungen.
function setupKeepaliveAlarm() {
  chrome.alarms.get('keepAlive', (alarm) => {
    if (chrome.runtime.lastError) return;
    if (!alarm) chrome.alarms.create('keepAlive', { periodInMinutes: 0.5 });
  });
}

// Bei JEDEM Worker-Start ausführen – nicht nur bei onInstalled/onStartup,
// sonst fehlt der Alarm nach jedem Neustart, der ohne diese Events passiert.
setupKeepaliveAlarm();

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'keepAlive') setupKeepaliveAlarm(); // erneuern falls verloren
});

chrome.runtime.onStartup.addListener(() => {
  setupKeepaliveAlarm();
  chrome.downloads.search({ state: 'interrupted', limit: 0 }, (downloads) => {
    const eigene = downloads.filter(dl => dl.byExtensionId === chrome.runtime.id);
    for (const dl of eigene) chrome.downloads.erase({ id: dl.id });
  });
});

// Version, deren Neuerungen die Infoseite beschreibt. Nur wer von etwas
// Aelterem kommt, bekommt sie zu sehen - ein reines Fehlerbehebungs-Update
// soll nicht jedes Mal ungefragt einen Tab aufreissen. Bei neuen Punkten auf
// der Seite hier mit hochziehen.
const INFO_VERSION = '1.0.7';

function versionKleiner(a, b) {
  const za = String(a).split('.').map(Number);
  const zb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(za.length, zb.length); i++) {
    const x = za[i] || 0, y = zb[i] || 0;
    if (x !== y) return x < y;
  }
  return false;
}

// Einmalig nach Installation oder Update: zeigen, was die Erweiterung kann
// bzw. was sich geaendert hat. Ein Chrome-Update ist kein Anlass dafuer.
function zeigeInfoseite({ reason, previousVersion }) {
  if (reason === 'install') {
    // Nichts weiter zu pruefen - hier ist alles neu.
  } else if (reason === 'update') {
    if (!previousVersion || !versionKleiner(previousVersion, INFO_VERSION)) return;
  } else {
    return;
  }

  const adresse = 'welcome.html?modus=' + reason
    + (previousVersion ? '&von=' + encodeURIComponent(previousVersion) : '');
  chrome.tabs.create({ url: chrome.runtime.getURL(adresse) });
}

chrome.runtime.onInstalled.addListener((details) => {
  setupKeepaliveAlarm();
  zeigeInfoseite(details);
});

chrome.tabs.onActivated.addListener((info) => updateIconForTab(info.tabId));
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  // Ohne "tabs"-Berechtigung liefert Chrome changeInfo.url nur für Hosts, die wir
  // sehen dürfen. Beim Verlassen einer unterstützten Seite fehlt es – daher status.
  if (!changeInfo.url && !changeInfo.status) return;
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    if (tabs[0]?.id === tabId) updateIconForTab(tabId);
  });
});

let downloadQueue = [];
let offscreenReady = false;
let creatingOffscreen = null;
let folderMap = {};
let activeExtractions = 0;
let notificationTimer = null;
let pendingNotifications = [];

// URLs die gerade von uns neu gestartet werden – verhindert Endlosschleife
const handledUrls = new Set();
// Modelle, deren Vorschaubild gerade geladen wird - nur damit zwei schnelle
// Downloads es nicht doppelt holen. Ob schon eines da ist, entscheidet ein
// Blick in den Ordner (siehe downloadImage), nicht ein gemerkter Vermerk.
const bildLaeuft = new Set();
const pendingImageFolders = new Set();

// --- Zustand über Service-Worker-Neustarts hinweg -------------------------
// Chrome beendet den Worker nach 30 s Untätigkeit; der Keepalive-Alarm weckt ihn
// zwar wieder, hält ihn aber nicht durchgehend am Leben. downloadQueue und
// folderMap müssen einen Neustart also überleben, sonst landen Dateien desselben
// Modells in verschiedenen Ordnern.
//
// WICHTIG: Der Ladevorgang bekommt einen harten Timeout. Ein Storage-Aufruf, der
// beim Worker-Start hängen bleibt, würde sonst jeden wartenden Aufrufer für immer
// blockieren – und damit die komplette Erweiterung, bis Chrome den Worker abräumt.
// Läuft der Timeout ab, wird mit Standardwerten weitergearbeitet.
function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('storage timeout')), ms))
  ]);
}

let statePromise = null;
function loadState() {
  if (!statePromise) {
    statePromise = withTimeout(
      chrome.storage.session.get(['folderMap', 'downloadQueue', 'isPaused']),
      1500
    ).then((s) => {
      folderMap = s.folderMap || {};
      downloadQueue = s.downloadQueue || [];
      isPaused = !!s.isPaused;
    }).catch((err) => {
      // Bewusst geschluckt: lieber mit leerem Zustand weiterlaufen als blockieren
      console.error('[State] Laden fehlgeschlagen, nutze Standardwerte:', err.message);
    });
  }
  return statePromise;
}

// Schreibvorgänge serialisieren, damit parallele Downloads sich nicht überschreiben
let saveChain = Promise.resolve();
function saveState() {
  saveChain = saveChain
    .then(() => chrome.storage.session.set({
      folderMap,
      downloadQueue
    }))
    .catch((err) => console.error('[State] Speichern fehlgeschlagen:', err));
}

const cyrillicMap = {
  'а':'a','б':'b','в':'v','г':'g','д':'d','е':'e','ё':'yo','ж':'zh','з':'z','и':'i',
  'й':'j','к':'k','л':'l','м':'m','н':'n','о':'o','п':'p','р':'r','с':'s','т':'t',
  'у':'u','ф':'f','х':'kh','ц':'ts','ч':'ch','ш':'sh','щ':'shch','ъ':'','ы':'y',
  'ь':'','э':'e','ю':'yu','я':'ya',
  'А':'A','Б':'B','В':'V','Г':'G','Д':'D','Е':'E','Ё':'Yo','Ж':'Zh','З':'Z','И':'I',
  'Й':'J','К':'K','Л':'L','М':'M','Н':'N','О':'O','П':'P','Р':'R','С':'S','Т':'T',
  'У':'U','Ф':'F','Х':'Kh','Ц':'Ts','Ч':'Ch','Ш':'Sh','Щ':'Shch','Ъ':'','Ы':'Y',
  'Ь':'','Э':'E','Ю':'Yu','Я':'Ya'
};

// Hoechstlaenge je Namensteil. Windows laesst Chrome nur 260 Zeichen Pfad;
// der Papierkorb haengt spaeter noch "_Trash_\" und "_deleted-<Datum>" an.
// Anlass 17.12.2026: eine PDF von Printables mit 124 Zeichen Namen. Gekuerzt
// wird mit Kennzeichen aus dem vollen Namen ("Anfang~k3f9.pdf"), damit zwei
// lange Namen mit gleichem Anfang nicht zusammenfallen. Die Endung bleibt.
const NAME_MAX = 80;
function kappeName(name, max = NAME_MAX) {
  if (name.length <= max) return name;
  const punkt = name.lastIndexOf('.');
  const endung = punkt > 0 && name.length - punkt <= 10 ? name.slice(punkt) : '';
  let h = 0;
  for (const c of name) h = (Math.imul(h, 31) + c.codePointAt(0)) >>> 0;
  const kennung = '~' + h.toString(36).slice(0, 5);
  return name.slice(0, max - endung.length - kennung.length).trimEnd() + kennung + endung;
}

function sanitizePath(path) {
  return path.split('/').map(segment =>
    kappeName(segment.split('').map(c => cyrillicMap[c] ?? c).join('').replace(/[<>:"/\\|?*]/g, '_'))
  ).join('/');
}

// Icons liegen als fertige PNGs im Paket (icons/<name><groesse>.png).
// Frueher wurden sie zur Laufzeit per OffscreenCanvas gezeichnet: einmal bei
// JEDEM Worker-Start und dreimal bei JEDEM Icon-Wechsel. Das sind
// Grafikressourcen im Service Worker, und der Worker startet sehr oft – bei
// jedem Tab-Wechsel und jedem Seitenladen. Verdacht: genau diese Last hat
// Chrome den Renderer-Prozess zerlegt, bis die Service-Worker-Registrierung
// ohne "Active worker" dastand und der Worker gar nicht mehr startete.
function setActionIcon(name) {
  chrome.action.setIcon({
    path: {
      16: `icons/${name}16.png`,
      32: `icons/${name}32.png`,
      48: `icons/${name}48.png`
    }
  }, () => {
    // lastError abholen, sonst unbehandelte Rejection wenn das Ziel weg ist
    if (chrome.runtime.lastError) return;
  });
}

// id: optional - fuer Meldungen, die auf einen Klick reagieren sollen
// (siehe notifications.onClicked weiter unten). bleibt: stehen lassen, bis
// der Nutzer sie wegklickt, statt nach wenigen Sekunden auszublenden.
function showNotification(title, message, id = '', bleibt = false) {
  try {
    chrome.notifications.create(id, {
      type: 'basic',
      iconUrl: 'icon128.png',
      title: title,
      message: message,
      priority: 2,
      requireInteraction: bleibt
    }, () => {
      if (chrome.runtime.lastError) console.error('Notification-Fehler:', chrome.runtime.lastError.message);
    });
  } catch (err) {
    console.error('Notification konnte nicht erstellt werden:', err);
  }
}

function queueNotification(source, fileName) {
  pendingNotifications.push({ source, fileName });
  clearTimeout(notificationTimer);
  notificationTimer = setTimeout(flushNotifications, 1500);
}

function flushNotifications() {
  if (pendingNotifications.length === 0) return;
  if (pendingNotifications.length === 1) {
    const { source, fileName } = pendingNotifications[0];
    showNotification(source, chrome.i18n.getMessage('notifyOneFile', [fileName]));
  } else {
    const sources = [...new Set(pendingNotifications.map(n => n.source))];
    const title = sources.length === 1 ? sources[0] : chrome.i18n.getMessage('notifyMultiSourceTitle');
    showNotification(title, chrome.i18n.getMessage('notifyManyFiles', [String(pendingNotifications.length)]));
  }
  pendingNotifications = [];
}

function setFolderMap(key, value) {
  const keys = Object.keys(folderMap);
  if (keys.length >= 100) delete folderMap[keys[0]];
  folderMap[key] = value;
  saveState();
}

function buildFolderName(modelName, source) {
  const transliterated = modelName.split('').map(c => cyrillicMap[c] ?? c).join('');
  // Ordner duerfen laenger sein als Dateien: Modelltitel wie "... – Kostenloses
  // 3D-Druckmodell – MakerWorld" kommen auf gut 90 Zeichen. Rechnung:
  // Ordner 100 + Zusatz 22 + Datei 80 + Papierkorb 27 bleibt unter 260.
  const clean = kappeName(transliterated.replace(/[<>:"/\\|?*]/g, '_').trim(), 100);
  const now = new Date();
  const pad = n => String(n).padStart(2, '0');
  // ISO-Datum: in jeder Sprache gleich lesbar und sortiert im Dateiexplorer
  // chronologisch, weil nach Namen sortieren dann auch nach Datum sortiert.
  const timestamp = `${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())}`;
  // Sprachneutral: kein Bindewort, damit der Ordnername in jeder
  // Oberflaechensprache identisch ausfaellt.
  return `${clean}_${source}_${timestamp}`;
}

// Reicht Fortschrittsmeldungen an die Modellseite weiter, wo das Banner sie
// anzeigt. Schlaegt das fehl (Tab geschlossen, Seite gewechselt), ist das
// unkritisch - der Download laeuft davon unabhaengig weiter.
function meldeFortschritt(tabId, daten) {
  if (!tabId) return;
  try {
    // action bewusst NACH dem Spread setzen: Sonst ueberschreibt ein in den
    // Daten verbliebenes action-Feld sie wieder, und das Banner wartet ewig.
    chrome.tabs.sendMessage(tabId, { ...daten, action: 'downloadProgress' }, () => {
      void chrome.runtime.lastError;
    });
  } catch { /* Tab existiert nicht mehr */ }
}

// Zuletzt gemeldeter gestoppter Download. Ein Modell besteht aus mehreren
// Dateien - ohne diese Sperre gaebe es pro Datei eine Benachrichtigung und
// einen Sprung in die Einstellungen.
let gestopptGemeldet = 0;

// Meldet fehlenden Websitezugriff fuer eine Plattform (Namen wie in
// PLATTFORM_ZUGRIFF, pruefung.js) und oeffnet die Einstellungen bei
// "Pruefung". Gibt true zurueck, wenn der Zugriff fehlt. Hoechstens alle 15 s
// eine Meldung - bei einem Archiv mit vielen Dateien sonst eine je Datei.
let zugriffGemeldet = 0;

// --- Fehlender Websitezugriff: Zeichen am Symbol, Meldung beim Start -------
//
// Ohne Websitezugriff verraet Chrome der Erweiterung nicht einmal, welche
// Seite ein Tab zeigt - beim Aufrufen einer Plattform laesst sich also
// nichts melden. Deshalb: ein rotes "!" am Symbol, solange der Zugriff fuer
// eine Plattform fehlt (Chrome meldet jede Aenderung), und beim Browserstart
// einmal eine Benachrichtigung. Ein Klick darauf oeffnet die Einstellungen
// bei "Pruefung".
const ZUGRIFF_MELDUNG = 'zugriff-fehlt';

async function zeigeZugriffsZeichen() {
  try {
    const fehlt = await fehlenderZugriff();
    await chrome.action.setBadgeText({ text: fehlt.length ? '!' : '' });
    // Ist der Zugriff wieder da, verfaellt "Beim Start nicht mehr anzeigen" -
    // geht er spaeter erneut verloren, soll wieder erinnert werden.
    if (!fehlt.length) await chrome.storage.local.remove('zugriffStartStumm');
    if (fehlt.length) {
      await chrome.action.setBadgeBackgroundColor({ color: '#e5484d' });
      await chrome.action.setTitle({ title: chrome.i18n.getMessage('noAccessBadge', [fehlt.join(', ')]) });
    } else {
      await chrome.action.setTitle({ title: chrome.i18n.getMessage('appName') });
    }
    return fehlt;
  } catch (err) {
    console.error('[Zugriff] Zeichen:', err);
    return [];
  }
}

zeigeZugriffsZeichen();
chrome.permissions.onAdded.addListener(() => zeigeZugriffsZeichen());
chrome.permissions.onRemoved.addListener(() => zeigeZugriffsZeichen());

// Beim Start beides: die Benachrichtigung, die stehen bleibt - und, weil
// Windows Benachrichtigungen unterdruecken kann, die Einstellungen bei
// "Pruefung" als Tab vorn, mit Erklaerung oben (zugriffFehlt). Wer den
// Zugriff absichtlich eingeschraenkt hat, schaltet das dort mit "Beim Start
// nicht mehr anzeigen" ab (zugriffStartStumm); das "!" am Symbol bleibt.
chrome.runtime.onStartup.addListener(async () => {
  const fehlt = await zeigeZugriffsZeichen();
  if (!fehlt.length) return;
  const { zugriffStartStumm } = await chrome.storage.local.get('zugriffStartStumm');
  if (zugriffStartStumm) return;
  showNotification(
    chrome.i18n.getMessage('noAccessStartTitle'),
    chrome.i18n.getMessage('noAccessStartMessage', [fehlt.join(', ')]),
    ZUGRIFF_MELDUNG,
    true
  );
  await chrome.storage.session.set({ optionenBereich: 'pruefung', zugriffFehlt: { plattformen: fehlt } });
  chrome.tabs.create({ url: chrome.runtime.getURL('options.html'), active: true });
});

chrome.notifications.onClicked.addListener(async (id) => {
  if (id !== ZUGRIFF_MELDUNG) return;
  chrome.notifications.clear(id);
  await chrome.storage.session.set({ optionenBereich: 'pruefung' });
  chrome.runtime.openOptionsPage();
});

// Von welcher Plattform kommt ein Download? Nach Referrer und Adresse, auch
// bei blob:-Adressen (die tragen den Host der Seite). Namen wie in
// PLATTFORM_ZUGRIFF (pruefung.js).
function plattformDesDownloads(item) {
  const s = [item.referrer, item.url, item.finalUrl].filter(Boolean).join(' ');
  if (/makerworld\.com|bblmw\.com/.test(s)) return 'MakerWorld';
  if (/printables\.com/.test(s)) return 'Printables';
  if (/thingiverse\.com/.test(s)) return 'Thingiverse';
  if (/cults3d\.com/.test(s)) return 'Cults3D';
  return null;
}
async function zugriffFehltGemeldet(plattform) {
  const eintrag = PLATTFORM_ZUGRIFF.find((p) => p.name === plattform);
  if (!eintrag) return false;
  let ok = true;
  try { ok = await chrome.permissions.contains({ origins: eintrag.origins }); } catch { /* dann annehmen: ok */ }
  if (ok) return false;
  if (Date.now() - zugriffGemeldet > 15000) {
    zugriffGemeldet = Date.now();
    showNotification(
      chrome.i18n.getMessage('noAccessTitle', [plattform]),
      chrome.i18n.getMessage('noAccessMessage'),
      ZUGRIFF_MELDUNG
    );
    // Grund hinterlegen: Die Einstellungen erklaeren damit oben, warum sie
    // von selbst aufgegangen sind (wie beim fehlenden Zielordner).
    await chrome.storage.session.set({ optionenBereich: 'pruefung', zugriffFehlt: { plattform } });
    chrome.runtime.openOptionsPage();
  }
  return true;
}

// Ohne nutzbaren Zielordner laedt die Erweiterung bewusst nichts herunter -
// auch nicht ersatzweise in den Downloads-Ordner. Genau das Durcheinander
// dort ist der Grund, warum es sie gibt. Gibt true zurueck, wenn es
// weitergehen darf.
async function zielordnerBereit(tabId) {
  const { state } = await targetDirStatus();
  if (state === 'granted') return true;

  // 'prompt' heisst: Ordner ist gesetzt, nur die Berechtigung fehlt. Das
  // braucht eine andere Meldung als ein fehlender Ordner, sonst sucht der
  // Nutzer an der falschen Stelle.
  const istAbgelaufen = state === 'prompt';

  // Auf der Seite immer melden - dort hat der Nutzer gerade hingesehen, und
  // ein haengendes Fortschrittsband waere schlimmer als eine Meldung zu viel.
  meldeFortschritt(tabId, {
    state: 'fehler',
    file: chrome.i18n.getMessage(istAbgelaufen ? 'bannerPermExpired' : 'bannerNoTarget'),
    text: chrome.i18n.getMessage('bannerOpenOptions')
  });

  if (Date.now() - gestopptGemeldet > 15000) {
    gestopptGemeldet = Date.now();
    showNotification(
      chrome.i18n.getMessage(istAbgelaufen ? 'permExpiredTitle' : 'noTargetTitle'),
      chrome.i18n.getMessage(istAbgelaufen ? 'permExpiredMessage' : 'noTargetMessage')
    );
    // Grund hinterlegen, damit die Einstellungsseite erklaeren kann, warum sie
    // gerade von selbst aufgegangen ist - sonst steht der Nutzer ohne
    // Zusammenhang vor einer Seite, die er nicht aufgerufen hat. Ueber den
    // Speicher statt ueber die Adresse, weil openOptionsPage() keine Parameter
    // nimmt und so auch ein bereits offener Tab erreicht wird.
    await chrome.storage.session.set({
      downloadGestoppt: { grund: istAbgelaufen ? 'berechtigung' : 'kein-ordner' }
    });
    chrome.runtime.openOptionsPage();
  }
  return false;
}

// chrome.downloads meldet sich nicht von selbst zurueck: Der Rueckruf kommt,
// sobald der Download *beginnt*. Ohne das hier liefe das Fortschrittsband
// weiter, obwohl die Datei laengst auf der Platte liegt.
function begleiteDownload(downloadId, tabId, datei) {
  if (!tabId) return;
  if (!downloadId) {
    meldeFortschritt(tabId, { file: datei, state: 'fehler', text: chrome.i18n.getMessage('bannerFailed') });
    return;
  }
  const horcher = (delta) => {
    if (delta.id !== downloadId || !delta.state || delta.state.current === 'in_progress') return;
    chrome.downloads.onChanged.removeListener(horcher);
    meldeFortschritt(tabId, delta.state.current === 'complete'
      ? { file: datei, state: 'fertig' }
      : { file: datei, state: 'fehler', text: chrome.i18n.getMessage('bannerFailed') });
  };
  chrome.downloads.onChanged.addListener(horcher);
}

// Versucht, eine Datei direkt in den vom Nutzer gewaehlten Zielordner zu
// schreiben. Gibt false zurueck, wenn kein Ordner gesetzt ist, die Berechtigung
// fehlt oder der Abruf scheitert - dann uebernimmt chrome.downloads wie bisher.
// Dieser Fallback ist wichtig: Nicht jede CDN-URL laesst sich per fetch holen,
// etwa wenn sie auf einen Host umleitet, fuer den wir keine Berechtigung haben.
async function tryWriteToTarget(url, relativePath) {
  try {
    const { state } = await targetDirStatus();
    if (state !== 'granted') return false;
    const res = await fetch(url, { credentials: 'include' });
    if (!res.ok) return false;
    return await writeToTargetDir(relativePath, await res.arrayBuffer());
  } catch (err) {
    if (DEBUG) console.log('[Ziel] Direktes Schreiben fehlgeschlagen:', err.message);
    return false;
  }
}

// --- Herkunftsvermerk ----------------------------------------------------
//
// Neben die Dateien kommt eine info.txt mit der Adresse der Modellseite.
// Aufbau wie ein Briefkopf: "Schluessel: Wert" je Zeile, dann eine
// Leerzeile, danach freier Text. So laesst sich spaeter die Beschreibung
// der Website anhaengen, ohne das Format zu aendern - und lesbar bleibt es
// auch mit dem Editor.
const INFO_DATEI = 'info.txt';

function infoInhalt({ titel, quelle, adresse, beschreibung }) {
  const jetzt = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const zeilen = [
    '# ' + chrome.i18n.getMessage('appName'),
    '# ' + chrome.i18n.getMessage('infoHeader'),
    '',
    'Titel: ' + (titel || ''),
    'Plattform: ' + (quelle || ''),
    'Adresse: ' + (adresse || ''),
    'Heruntergeladen: ' + [
      jetzt.getFullYear() + '-' + pad(jetzt.getMonth() + 1) + '-' + pad(jetzt.getDate()),
      pad(jetzt.getHours()) + ':' + pad(jetzt.getMinutes())
    ].join(' '),
    ''
  ];
  // Die Beschreibung der Website steht im freien Teil nach der Leerzeile -
  // dort, wo auch eigene Notizen hingehoeren.
  if (beschreibung) zeilen.push(...beschreibung.split('\n'));
  zeilen.push('');
  // CRLF: Die Datei wird in erster Linie unter Windows gelesen, und der
  // Editor bricht dort sonst nicht um.
  return zeilen.join('\r\n');
}

// --- Beschreibung der Modellseite -----------------------------------------
//
// Laeuft im Tab der Plattform, also mit der Anmeldung des Nutzers und ohne
// eigene Berechtigung - Abrufe dort sind Abrufe derselben Seite. Jede
// Plattform legt die Beschreibung anders ab:
//
//   MakerWorld   in den Seitendaten (__NEXT_DATA__), als Uebersetzung und im
//                Original. Neu abgerufen: Nach einem Wechsel innerhalb der
//                Seite gehoeren die Daten im Tab noch zur vorigen.
//   Printables   Block unter "Description". Auf dem Reiter "Files", wo man
//                herunterlaedt, steht er nicht - also die Modellseite holen.
//   Thingiverse  Reiter "Details" mit Absaetzen; sonst die Seitendaten
//                (ld+json), die haben die Absaetze verloren.
//   Cults        Heruntergeladen wird auf der Bestellseite - also die
//                Modellseite holen, Block unter "Beschreibung".
//
// Gibt reinen Text zurueck: Absaetze und Aufzaehlungen bleiben erhalten,
// Verweise bekommen ihre Adresse in Klammern dahinter.
async function beschreibungAusSeite(plattform, modellAdresse) {
  const BLOCK = /^(P|DIV|LI|UL|OL|H[1-6]|TR|TABLE|SECTION|ARTICLE|BLOCKQUOTE|PRE|HR|FIGURE)$/;
  const zuText = (wurzel) => {
    let aus = '';
    const lauf = (knoten) => {
      for (const n of knoten.childNodes) {
        if (n.nodeType === 3) { aus += n.nodeValue.replace(/\s+/g, ' '); continue; }
        if (n.nodeType !== 1) continue;
        const tag = n.tagName;
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'BUTTON') continue;
        if (tag === 'BR') { aus += '\n'; continue; }
        const block = BLOCK.test(tag);
        if (block) aus += '\n';
        if (tag === 'LI') aus += '\u2022 ';
        lauf(n);
        const ziel = tag === 'A' ? n.getAttribute('href') || '' : '';
        // Adresse dahinter - ausser der Verweistext ist selbst schon eine.
        if (/^https?:/i.test(ziel) && !/^\s*https?:/i.test(n.textContent || '')) aus += ' (' + ziel + ')';
        if (block) aus += '\n';
      }
    };
    lauf(wurzel);
    const roh = aus.split('\n').map((z) => z.replace(/[ \t]+/g, ' ').trim());
    // Steckt der Text eines Punktes in einem eigenen Absatz, stuende der
    // Punkt allein in seiner Zeile - dann rueckt er vor den Text.
    for (let i = 0; i < roh.length; i++) {
      if (roh[i] !== '•') continue;
      let j = i + 1;
      while (j < roh.length && roh[j] === '') j++;
      if (j < roh.length) roh[j] = '• ' + roh[j];
      roh[i] = '';
    }
    const zeilen = roh.filter((z, i, alle) => z !== '' || alle[i - 1] !== '');   // nie zwei Leerzeilen
    // Manche Seiten packen jeden Aufzaehlungspunkt in einen eigenen Absatz;
    // die Leerzeile dazwischen faellt weg, damit die Liste eine Liste bleibt.
    const ohneLuecken = zeilen.filter((z, i) =>
      z !== '' || !(zeilen[i - 1]?.startsWith('• ') && zeilen[i + 1]?.startsWith('• ')));
    return ohneLuecken.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  };
  const ausHtml = (html) => zuText(new DOMParser().parseFromString(html, 'text/html').body);
  const ausLd = (doc) => {
    for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const j = JSON.parse(s.textContent);
        const d = Array.isArray(j) ? j.find((x) => x && x.description)?.description : j.description;
        if (d) return String(d).trim();
      } catch { /* naechster Block */ }
    }
    return '';
  };
  const hole = async (url) => new DOMParser().parseFromString(
    await (await fetch(url, { credentials: 'include' })).text(), 'text/html');

  try {
    const url = (modellAdresse || location.href).split('#')[0];
    let text = '';
    if (plattform === 'MakerWorld') {
      const doc = await hole(url);
      const daten = JSON.parse(doc.getElementById('__NEXT_DATA__')?.textContent || '{}');
      const modell = daten?.props?.pageProps?.design;
      const html = modell?.summaryTranslated || modell?.summary || '';
      text = html ? ausHtml(html) : ausLd(doc);
    } else if (plattform === 'Thingiverse') {
      const teile = [...document.querySelectorAll('[class*="DetailDescription__detailDescriptionPart"]')];
      text = teile.map(zuText).filter(Boolean).join('\n\n') || ausLd(document) || ausLd(await hole(url));
    } else if (plattform === 'Printables') {
      // Immer die Hauptseite des Modells: Die Reiter (".../files",
      // ".../comments") liefern nur die Kurzfassung.
      const doc = await hole(url.replace(/(\/model\/\d+[^/?]*).*$/, '$1'));
      const kopf = [...doc.querySelectorAll('h2')]
        .find((h) => /^(Description|Beschreibung)$/i.test(h.textContent.trim()));
      const block = kopf?.closest('.section-header')?.parentElement?.querySelector('.user-inserted')
        || doc.querySelector('.user-inserted');
      text = block ? zuText(block) : ausLd(doc);
    } else if (plattform === 'Cults') {
      const doc = await hole(url);
      const block = doc.querySelector('.creation-page__tab-section .rich');
      text = block ? zuText(block) : ausLd(doc);
    }
    // Obergrenze: Die info.txt soll lesbar bleiben, und manche Seiten
    // haengen ganze Anleitungen an.
    return text.length > 20000 ? text.slice(0, 20000) + '\n[...]' : text;
  } catch {
    return '';
  }
}

async function holeBeschreibung(tabId, plattform, adresse) {
  if (!tabId) return '';
  try {
    const [ergebnis] = await chrome.scripting.executeScript({
      target: { tabId },
      func: beschreibungAusSeite,
      args: [plattform, adresse || null]
    });
    return typeof ergebnis?.result === 'string' ? ergebnis.result : '';
  } catch (err) {
    if (DEBUG) console.log('[Info] Beschreibung nicht gelesen:', err.message);
    return '';
  }
}

// Bestehende info.txt um die Beschreibung ergaenzen - aber nur, wenn nach
// dem Kopf ("Titel:", "Adresse:" ...) noch nichts steht. Gibt den neuen
// Inhalt zurueck, oder null, wenn nichts zu tun ist oder die Datei nicht
// nach unserem Aufbau aussieht.
function infoMitBeschreibung(bisher, beschreibung) {
  if (!beschreibung) return null;
  const zeilen = bisher.split(/\r?\n/);
  const kopf = zeilen.findIndex((z) => /^(Titel|Adresse|Plattform|Heruntergeladen):/.test(z));
  if (kopf < 0) return null;
  let ende = zeilen.indexOf('', kopf);
  if (ende < 0) ende = zeilen.length;
  if (zeilen.slice(ende + 1).some((z) => z.trim() !== '')) return null;
  return [...zeilen.slice(0, ende), '', ...beschreibung.split('\n'), ''].join('\r\n');
}

async function schreibeInfo(folderName, angaben) {
  try {
    const pfad = folderName + '/' + INFO_DATEI;
    const bisher = await readTargetFile(pfad);
    if (bisher === null) {
      await writeToTargetDir(pfad, new Blob([infoInhalt(angaben)], { type: 'text/plain' }));
      return;
    }
    // Schon da, etwa von einem frueheren Herunterladen. Nie ueberschreiben:
    // In der Datei kann inzwischen mehr stehen, als wir hineingeschrieben
    // haben. Nur wenn der freie Teil noch leer ist - aeltere Fassungen
    // schrieben keine Beschreibung -, kommt die Beschreibung dazu.
    const ergaenzt = infoMitBeschreibung(bisher, angaben.beschreibung);
    if (ergaenzt) await writeToTargetDir(pfad, new Blob([ergaenzt], { type: 'text/plain' }));
  } catch (err) {
    if (DEBUG) console.log('[Info] info.txt nicht geschrieben:', err.message);
  }
}

// saveAs: false bei allen eigenen Downloads.
// Hat der Nutzer "Speicherort immer erfragen" aktiviert, wuerde Chrome sonst
// fuer JEDE Datei einen Dialog zeigen - bei einem entpackten ZIP also zwanzig
// hintereinander. Die Erweiterung wird ja gerade installiert, damit nicht mehr
// gefragt wird. Chromes Dialog fuer den urspruenglichen Download der Webseite
// bleibt davon unberuehrt, den koennen wir nicht unterdruecken.
// Ein Vorschaubild je Modell. Ob es schon eines gibt, sagt der Ordner selbst:
// Laedt man mehrere Dateien eines Modells einzeln, kommt das Bild nur einmal;
// hat man den Ordner geloescht oder das Bild entfernt, kommt es wieder.
// Frueher stand das in einem Vermerk je Ordnername - der blieb nach einem
// gescheiterten Versuch oder einem geloeschten Ordner stehen, und das Bild
// fehlte (beobachtet 29.11.2026).
async function hatVorschau(folderName) {
  for (const ext of ['jpg', 'png', 'webp', 'gif']) {
    if (await targetFileExists(`${folderName}/preview.${ext}`)) return true;
  }
  return false;
}

async function downloadImage(imageUrl, folderName) {
  if (!imageUrl || bildLaeuft.has(folderName)) return;
  bildLaeuft.add(folderName);
  try {
    const schonDa = await hatVorschau(folderName);
    if (DEBUG) console.log('[IMG]', folderName.substring(0, 40), '| schon da:', schonDa);
    if (schonDa) return;
    let ext = 'jpg';
    try {
      const pathname = new URL(imageUrl).pathname.toLowerCase();
      if (pathname.endsWith('.png')) ext = 'png';
      else if (pathname.endsWith('.webp')) ext = 'webp';
      else if (pathname.endsWith('.gif')) ext = 'gif';
    } catch {}
    handledUrls.add(imageUrl);
    if (await tryWriteToTarget(imageUrl, `${folderName}/preview.${ext}`)) return;
    await new Promise((fertig) => chrome.downloads.download({
      url: imageUrl,
      filename: `STL_Downloads/${folderName}/preview.${ext}`,
      conflictAction: 'uniquify',
      saveAs: false
    }, () => fertig()));
  } finally {
    handledUrls.delete(imageUrl);
    bildLaeuft.delete(folderName);
  }
}

async function setupOffscreenDocument() {
  if (offscreenReady) return;
  if (creatingOffscreen) {
    await creatingOffscreen;
    return;
  }
  // Sofort sperren – BEVOR irgendein await, sonst Race Condition bei parallelen ZIP-Downloads
  creatingOffscreen = (async () => {
    // Gibt es das Dokument schon, wird es weiterbenutzt - NIE geschlossen.
    // Frueher wurde es hier geschlossen und neu angelegt, sobald der Service
    // Worker nach einem Schlaf "offscreenReady" vergessen hatte. Ein Archiv,
    // das gerade entpackt wurde, war damit mittendrin weg (beobachtet
    // 17.12.2026 bei 6,7 GB - bei kleinen Archiven fiel es nie auf).
    try {
      if (await chrome.offscreen.hasDocument()) {
        offscreenReady = true;
        return;
      }
    } catch {}
    await chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['DOM_PARSER'],
      justification: 'Entpacken der Zip-Dateien im Browser-Speicher'
    });
  })();
  try {
    await creatingOffscreen;
  } catch (err) {
    console.error('[Offscreen] Erstellung fehlgeschlagen:', err);
  } finally {
    if (offscreenReady) creatingOffscreen = null;
  }
}

// Verarbeitet einen Download, den ein Content-Script abgefangen hat, bevor der
// Browser ihn starten konnte - fuer Thingiverse, Printables und MakerWorld.
// dateiname: optional, wenn die Adresse ihn nicht traegt (Thingiverse
// download:<nr> - der Name steht dort im download-Attribut des Links).
async function handleInterceptedDownload(cdnUrl, imageUrl, tab, source, dateiname = '') {
  await loadState();
  if (isPaused) return;
  // Gilt fuer alle drei Plattformen. Thingiverse lief hier frueher vorbei und
  // landete ueber den Fallback im Downloads-Ordner.
  if (!await zielordnerBereit(tab?.id)) return;
  let modelName = 'Model';

  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const h1 = document.querySelector('h1');
        return h1 ? h1.innerText.trim() : document.title;
      }
    });
    if (results?.[0]?.result) modelName = results[0].result;
  } catch (err) {
    console.error('Thingiverse Tab-Script fehlgeschlagen:', err);
  }

  const folderKey = tab?.url;
  let finalFolderName;
  if (folderKey && folderMap[folderKey]) {
    finalFolderName = folderMap[folderKey];
  } else {
    finalFolderName = buildFolderName(modelName, source);
    if (folderKey) setFolderMap(folderKey, finalFolderName);
  }

  holeBeschreibung(tab?.id, source, folderKey).then((beschreibung) =>
    schreibeInfo(finalFolderName, { titel: modelName, quelle: source, adresse: folderKey, beschreibung }));

  const urlWithoutQuery = cdnUrl.split('?')[0];
  const rawFileName = dateiname || urlWithoutQuery.split('/').pop();
  const cleanFileName = (() => { try { return decodeURIComponent(rawFileName); } catch { return rawFileName; } })();
  const urlPath = urlWithoutQuery.toLowerCase();
  if (urlPath.endsWith('.zip') || cleanFileName.toLowerCase().endsWith('.zip')) {
    if (downloadQueue.some(item => item.url === cdnUrl)) { if (DEBUG) console.log('[DL] SKIP zip duplikat'); return; }
    downloadQueue.push({ url: cdnUrl, folderName: finalFolderName, imageUrl, source, tabId: tab?.id });
    saveState();
    await setupOffscreenDocument();
    if (offscreenReady && downloadQueue.length > 0) processQueue();
  } else {
    const safeFileName = sanitizePath(cleanFileName);
    if (DEBUG) console.log('[DL] download:', safeFileName, '→', finalFolderName, '| imageUrl:', !!imageUrl);
    // Beide URL-Varianten eintragen (Kyrillisch + percent-encoded), da Chrome beim Download normalisiert
    handledUrls.add(cdnUrl);
    try { handledUrls.add(new URL(cdnUrl).href); } catch {}
    meldeFortschritt(tab?.id, { file: safeFileName, state: 'laden' });
    const direkt = await tryWriteToTarget(cdnUrl, `${finalFolderName}/${safeFileName}`);
    meldeFortschritt(tab?.id, {
      file: safeFileName,
      state: direkt ? 'fertig' : 'laden',
      text: direkt ? undefined : ''
    });
    if (direkt) {
      handledUrls.delete(cdnUrl);
      try { handledUrls.delete(new URL(cdnUrl).href); } catch {}
    } else {
      chrome.downloads.download({
        url: cdnUrl,
        filename: `STL_Downloads/${finalFolderName}/${safeFileName}`,
        conflictAction: 'uniquify',
        saveAs: false
      }, (downloadId) => {
        handledUrls.delete(cdnUrl);
        try { handledUrls.delete(new URL(cdnUrl).href); } catch {}
        begleiteDownload(downloadId, tab?.id, safeFileName);
      });
    }
    if (imageUrl) {
      downloadImage(imageUrl, finalFolderName);
    } else if (tab?.id && !pendingImageFolders.has(finalFolderName)) {
      pendingImageFolders.add(finalFolderName);
      setTimeout(async () => {
        pendingImageFolders.delete(finalFolderName);
        try {
          // Wie getOgImage in content_main.js: Thingiverses allgemeines
          // Werbebild ueberspringen und dann das erste Karussellbild nehmen.
          const results = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: () => {
              const og = document.querySelector('meta[property="og:image"], meta[name="og:image"]')?.content || null;
              if (og && !/ThingiverseOpenGraph/i.test(og)) return og;
              const titel = document.querySelector('img[alt^="Carousel image"]');
              return titel?.currentSrc || titel?.src || null;
            }
          });
          const img = results?.[0]?.result;
          if (img) downloadImage(img, finalFolderName);
        } catch {}
      }, 2000);
    }
    queueNotification(source, safeFileName);
  }
}

function processQueue() {
  if (downloadQueue.length === 0) return;
  const item = downloadQueue.shift();
  saveState();
  chrome.runtime.sendMessage({
    action: 'unzipAndDownload',
    url: item.url,
    folderName: item.folderName,
    source: item.source,
    tabId: item.tabId
  });
  if (item.imageUrl) {
    downloadImage(item.imageUrl, item.folderName);
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === 'thingiverseIntercept') {
    if (DEBUG) console.log('[TV] intercept:', message.url.split('/').pop(), '| imageUrl:', !!message.imageUrl);
    // Wie bei MakerWorld/Printables: Pausiert heisst Haende weg - die Seite
    // laedt dann selbst. Sonst uebernehmen wir (auch ohne Zielordner: dann
    // stoppt handleInterceptedDownload mit Hinweis, statt dass die Datei im
    // Download-Ordner landet).
    (async () => {
      await loadState();
      if (isPaused) { sendResponse({ ok: false }); return; }
      handleInterceptedDownload(message.url, message.imageUrl || null, sender.tab, 'Thingiverse',
                                message.dateiname || '');
      sendResponse({ ok: true });
    })();
    return true;
  }
  // Von content_dl_* abgefangener Download auf Printables oder MakerWorld.
  // Die Bestaetigung ist Teil der Absicherung: Bleibt sie aus, startet die
  // Seite den urspruenglichen Download doch, statt ihn zu verlieren.
  if (message.action === 'interceptedDownload') {
    const url = message.url || '';
    // Nicht der Seite vertrauen - nur bekannte Auslieferungshosts akzeptieren
    if (!/^https:\/\/(files\.printables\.com|[^/]*\.bblmw\.com)\//i.test(url)) {
      sendResponse({ ok: false });
      return true;
    }
    const quelle = /\.bblmw\.com\//i.test(url) ? 'MakerWorld' : 'Printables';
    if (DEBUG) console.log('[DL] abgefangen:', quelle, url.split('/').pop().split('?')[0]);

    (async () => {
      // Pausiert heisst: Haende weg. Ohne "ok: false" wuerde die Seite den
      // Download zwar selbst starten, die Erweiterung ihn aber trotzdem noch
      // wegen des fehlenden Zielordners stoppen - genau das, was Pause
      // abschalten soll.
      await loadState();
      if (isPaused) {
        sendResponse({ ok: false });
        return;
      }
      // "Im Bambu Studio oeffnen": nur mitladen, wenn das in den
      // Einstellungen nicht abgeschaltet ist (ab Werk an).
      if (message.ausStudio) {
        const { studioMitladen } = await chrome.storage.local.get('studioMitladen');
        if (studioMitladen === false) { sendResponse({ ok: false }); return; }
      }
      // Ohne Zielordner wird bewusst NICHT heruntergeladen: Der Nutzer soll
      // merken, dass noch etwas fehlt, statt dass Chrome ihn fuer jede Datei
      // nach dem Speicherort fragt. "ok: true" haelt den Klick blockiert, die
      // Seite startet den urspruenglichen Download also nicht ersatzweise.
      if (!await zielordnerBereit(sender.tab?.id)) {
        sendResponse({ ok: true });
        return;
      }
      handleInterceptedDownload(url, message.imageUrl || null, sender.tab, quelle, message.dateiname || '');
      sendResponse({ ok: true });
    })();
    return true;
  }
  if (message.action === 'progressRelay') {
    const { tabId, action, ...rest } = message;
    meldeFortschritt(tabId, rest);
  }
  if (message.action === 'offscreenReady') {
    offscreenReady = true;
    creatingOffscreen = null;
    loadState().then(processQueue);
  }
  if (message.action === 'startDownload') {
    const safe = sanitizePath(message.filename);
    if (!safe.startsWith('STL_Downloads/')) {
      console.error('[Download] Ungültiger Pfad abgelehnt:', safe);
      sendResponse();
      return true;
    }
    activeExtractions++;
    handledUrls.add(message.url);
    chrome.downloads.download({
      url: message.url,
      filename: safe,
      conflictAction: 'uniquify',
      saveAs: false
    }, () => {
      activeExtractions = Math.max(0, activeExtractions - 1);
      handledUrls.delete(message.url);
      chrome.runtime.sendMessage({ action: 'downloadInitiated', url: message.url });
      sendResponse();
    });
    return true; // asynchrone sendResponse ankündigen
  }
  // Übersetzt wird hier, nicht im Offscreen-Dokument: dort gibt es kein chrome.i18n.
  if (message.action === 'successNotification') {
    showNotification(
      chrome.i18n.getMessage('notifySuccessTitle'),
      chrome.i18n.getMessage('notifyUnpacked', [message.source, message.folderName])
    );
  }
  if (message.action === 'errorNotification') {
    const text = message.i18nKey
      ? chrome.i18n.getMessage(message.i18nKey, message.i18nParams || [])
      : message.message;
    showNotification(chrome.i18n.getMessage('notifyErrorTitle'), text);
  }
  if (message.action === 'downloadFinished') {
    loadState().then(() => {
      if (downloadQueue.length === 0) return;
      setupOffscreenDocument().then(() => {
        if (offscreenReady) processQueue();
      });
    });
  }
});

chrome.downloads.onCreated.addListener(async (downloadItem) => {
  await loadState();
  if (isPaused) return;
  const isBlobCE = downloadItem.url?.startsWith('blob:chrome-extension://');
  const isInHandled = handledUrls.has(downloadItem.url);
  // Chrome feuert beim SW-Start onCreated für alle kürzlich abgeschlossenen Downloads nach – ignorieren
  if (downloadItem.state === 'complete') return;
  // 1. Eigene Downloads ignorieren (Endlosschleifen-Schutz)
  if (isBlobCE) return;
  if (isInHandled) return;
  // Chrome resumed einen alten Download den wir initiiert haben – nicht nochmal verarbeiten
  if (downloadItem.byExtensionId === chrome.runtime.id) {
    chrome.downloads.cancel(downloadItem.id);
    chrome.downloads.erase({ id: downloadItem.id });
    return;
  }
  // Eigene resumed Downloads erkannt am Pfad (Fallback)
  if ((downloadItem.filename || '').includes('STL_Downloads')) return;

  // Kein Websitezugriff auf die Plattform: melden und den Download nicht
  // anfassen. Muss vor allem anderen stehen - unten werden blob:-Downloads
  // uebergangen und die von Thingiverse sogar abgebrochen, weil wir die Datei
  // angeblich schon selbst laden. Ohne Zugriff stimmt das nicht.
  const plattform = plattformDesDownloads(downloadItem);
  if (plattform && await zugriffFehltGemeldet(plattform)) return;
  // Thingiverse Blob-Downloads canceln – wir laden bereits von der CDN-URL
  if (downloadItem.url?.startsWith('blob:https://www.thingiverse.com/')) {
    chrome.downloads.cancel(downloadItem.id);
    chrome.downloads.erase({ id: downloadItem.id });
    return;
  }
  if (downloadItem.url?.startsWith('blob:')) return;

  // 2. Quelle erkennen – per Referrer ODER URL (synchron)
  const ref = downloadItem.referrer || '';
  const urlStr = downloadItem.url || '';

  const isMakerWorld = ref.includes('makerworld.com') || urlStr.includes('makerworld.com') || urlStr.includes('bblmw.com');
  const isPrintables = ref.includes('printables.com') || urlStr.includes('printables.com');
  // Cults: Gratis-Modelle laufen ueber eine Bestellung, die der Nutzer selbst
  // anlegt. Wir greifen erst beim Link "Herunterladen aller" ein - ein
  // gewoehnlicher Link auf cults3d.com/<sprache>/downloaden/<nr>, der auf
  // download.cults3d.com weiterleitet und dort eine ZIP liefert.
  const isCults = ref.includes('cults3d.com') || urlStr.includes('cults3d.com');

  // Tabs früh abfragen – für Thingiverse-Fallback und Startup-Schutz
  const tabs = await chrome.tabs.query({});
  const hasThingiTab = tabs.some(t => t.url?.includes('thingiverse.com'));

  // Thingiverse-Erkennung: URL/Referrer enthält thingiverse.com,
  // ODER Download kommt vom Thingiverse-CDN während ein Thingiverse-Tab offen ist
  const isThingiverse = ref.includes('thingiverse.com') || urlStr.includes('thingiverse.com')
    || (hasThingiTab && urlStr.includes('cdn.thingiverse.com'));

  if (!isMakerWorld && !isPrintables && !isThingiverse && !isCults) return;

  const source = isMakerWorld ? 'MakerWorld' : isPrintables ? 'Printables'
    : isCults ? 'Cults' : 'Thingiverse';
  const sourceKeyword = isMakerWorld ? 'makerworld.com' : isPrintables ? 'printables.com'
    : isCults ? 'cults3d.com' : 'thingiverse.com';

  const referrerOrigin = ref ? (() => { try { return new URL(ref).origin; } catch { return null; } })() : null;

  // 3. Startup-Schutz: passender Tab muss offen sein
  if (!isThingiverse) {
    const hasOpenTab = referrerOrigin
      ? tabs.some(t => { try { return new URL(t.url).origin === referrerOrigin; } catch { return false; } })
      : tabs.some(t => t.url?.includes(sourceKeyword));
    if (!hasOpenTab) return;
  } else {
    if (!hasThingiTab) return;
  }

  // Cults: Abrufen laesst sich nur die signierte Adresse, auf die der Link
  // weiterleitet (siehe unten bei "Download abwickeln"). Kennt Chrome sie
  // noch nicht, bleibt der Download, wie er ist - besser im Download-Ordner
  // als abgebrochen und dann an der Sperre gescheitert.
  if (DEBUG && isCults) console.log('[DL] Cults:', { url: urlStr, finalUrl: downloadItem.finalUrl, mime: downloadItem.mime, filename: downloadItem.filename });
  // Der Host hiess frueher download.cults3d.com, inzwischen
  // downloader.cults3d.com - daher beide (und kuenftige Varianten) zulassen.
  if (isCults && !/^https:\/\/download[a-z0-9-]*\.cults3d\.com\//.test(downloadItem.finalUrl || '')) return;
  // Die Adresse, von der wir die Datei selbst holen. Bei Cults ist das die
  // signierte Weiterleitung; nur sie traegt auch die Dateiendung - der Link
  // auf der Bestellseite (/downloads/<nr>?creation=...) hat keine.
  const abrufUrl = isCults ? downloadItem.finalUrl : urlStr;

  // 4. Dateityp prüfen
  const filenameLower = (downloadItem.filename || '').toLowerCase();
  const urlLower = (() => { try { return new URL(abrufUrl).pathname.toLowerCase(); } catch { return abrufUrl.toLowerCase(); } })();
  const pfadOderName = (endung) => filenameLower.endsWith(endung) || urlLower.includes(endung);
  const istCultsAlles = isCults && (() => { try { return !new URL(urlStr).searchParams.has('blueprint'); } catch { return false; } })();
  const isStl  = pfadOderName('.stl');
  const is3mf  = pfadOderName('.3mf');
  const isGcode = pfadOderName('.gcode');
  const isPdf  = pfadOderName('.pdf');
  const isZip  = pfadOderName('.zip')
    || downloadItem.mime === 'application/zip'
    || downloadItem.mime === 'application/x-zip-compressed'
    || downloadItem.mime === 'application/x-zip'
    // "Download all" liefert bei Cults immer eine ZIP, auch wenn weder Name
    // noch Adresse noch MIME-Typ (oft octet-stream) das schon verraten.
    || (istCultsAlles && !isStl && !is3mf && !isGcode && !isPdf);
  if (!isZip && !isStl && !is3mf && !isGcode && !isPdf) return;

  // Fehlt der Zielordner, wird der Download abgebrochen statt im
  // Downloads-Ordner abgelegt. Hier hat Chrome ihn schon begonnen - also
  // zuruecknehmen, sonst liegt die Datei doch wieder am falschen Platz.
  const zielTab = (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  if (!await zielordnerBereit(zielTab?.id)) {
    chrome.downloads.cancel(downloadItem.id);
    chrome.downloads.erase({ id: downloadItem.id });
    return;
  }

  // 5. Modellname aus offenem Tab lesen
  let modelName = 'Model';
  let imageUrl = null;
  const referrer = ref;
  let matchingTab = null;
  // Bei Cults steht der Download auf der Bestellseite; info.txt und der
  // Ordnerschluessel sollen aber auf die Modellseite zeigen.
  let cultsModellSeite = null;

  try {
    // Printables: Modell-ID aus CDN-URL extrahieren und direkt den richtigen Tab finden
    // (verhindert Fehler wenn Referrer die Such-Seite ist statt der Modell-Seite)
    if (isPrintables) {
      const modelIdMatch = urlStr.match(/\/prints\/(\d+)\//);
      if (modelIdMatch) {
        const modelId = modelIdMatch[1];
        matchingTab = tabs.find(t => t.url?.includes(`printables.com/model/${modelId}`));
      }
    }
    // Cults: Der Referrer ist nur "https://cults3d.com/" - die Seite gibt
    // keinen Pfad preis. Geklickt wurde aber eben gerade, also ist es der
    // aktive Tab; sonst irgendeine offene Bestellseite.
    if (isCults) {
      const aktiv = (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
      matchingTab = aktiv?.url?.includes('cults3d.com') ? aktiv
        : tabs.find(t => /cults3d\.com\/[a-z]{2}\/(bestellungen|orders|commandes|pedidos|ordini)\//.test(t.url || ''))
          ?? tabs.find(t => t.url?.includes('cults3d.com'));
    }
    // Mit Referrer: exakt per URL matchen. Ohne Referrer (Thingiverse): per Domain-Keyword
    if (!matchingTab) {
      const referrerPath = referrer ? referrer.split('?')[0] : null;
      matchingTab = referrerPath
        ? (tabs.find(t => t.url?.startsWith(referrerPath)) ?? tabs.find(t => { try { return new URL(t.url).origin === referrerOrigin; } catch { return false; } }))
        : tabs.find(t => t.url?.includes(sourceKeyword));
    }
    if (matchingTab && isCults) {
      // Auf der Bestellseite ist die h1 nur "Herunterladen #85250637". Den
      // Titel liefert der Link zur Modellseite, erkannt am Kurznamen aus dem
      // Download-Link - der ist in jeder Sprache gleich, der Pfad davor nicht.
      let kurzname = null;
      try { kurzname = new URL(urlStr).searchParams.get('creation'); } catch {}
      const results = await chrome.scripting.executeScript({
        target: { tabId: matchingTab.id },
        args: [kurzname],
        func: (kurz) => {
          const istModell = (a) => {
            try {
              const pfad = new URL(a.href).pathname.replace(/\/+$/, '');
              return kurz ? pfad.endsWith('/' + kurz) : /\/(modell-3d|3d-model|modele-3d|modelo-3d|modello-3d)\//.test(pfad);
            } catch { return false; }
          };
          const links = [...document.querySelectorAll('a[href]')].filter(istModell);
          const mitText = links.find(a => (a.innerText || '').trim());

          // Das Vorschaubild steht ein paar Ebenen ueber dem Titel, nicht im
          // Link selbst. Es ist ein 113-Pixel-Daumennagel von images.cults3d.com
          // - dessen Adresse traegt aber das Original von fbi.cults3d.com am
          // Ende mit, und das nehmen wir.
          // Ist das Titelbild ein GIF, zeigt Cults statt <img> ein <video>
          // (MP4 von videos.cults3d.com) - auch dessen Adresse traegt das
          // Original am Ende.
          let bild = null;
          for (let k = mitText, stufe = 0; k && !bild && stufe < 6; stufe++) {
            k = k.parentElement;
            bild = k?.querySelector('img, video') || null;
          }
          let imgUrl = bild?.currentSrc || bild?.src || null;
          const original = imgUrl ? imgUrl.lastIndexOf('https://') : -1;
          if (original > 0) imgUrl = imgUrl.slice(original);

          return {
            title: (mitText?.innerText || '').trim() || null,
            modelUrl: mitText?.href || links[0]?.href || null,
            imgUrl
          };
        }
      });
      const r = results?.[0]?.result;
      if (r?.title) modelName = r.title;
      if (r?.imgUrl) imageUrl = r.imgUrl;
      if (r?.modelUrl) cultsModellSeite = r.modelUrl;
    } else if (matchingTab) {
      const results = await chrome.scripting.executeScript({
        target: { tabId: matchingTab.id },
        func: () => {
          const h1 = document.querySelector('h1');
          const title = h1 ? h1.innerText.trim() : document.title;
          const ogImage = document.querySelector('meta[property="og:image"], meta[name="og:image"]');
          return { title, imgUrl: ogImage?.content || null };
        }
      });
      if (results?.[0]?.result) {
        modelName = results[0].result.title;
        imageUrl = results[0].result.imgUrl;
      }
    }
  } catch (err) {
    console.error('Tab-Script fehlgeschlagen:', err);
  }

  if (modelName === 'Model' && downloadItem.filename) {
    const baseName = downloadItem.filename.split(/[\\/]/).pop() || 'Model';
    modelName = baseName.replace(/\.zip$/i, '').replace(/-3mf$/i, '').replace(/-stl$/i, '')
      .replace(/\d{8}-\d+-[a-z0-9]+$/i, '');
  }

  // 6. Ordnername generieren
  // Key = Tab-URL (spezifische Modellseite), nicht der Referrer (könnte für mehrere Modelle gleich sein)
  const folderKey = cultsModellSeite || matchingTab?.url || referrer;
  let finalFolderName;
  if (folderKey && folderMap[folderKey]) {
    finalFolderName = folderMap[folderKey];
    imageUrl = null;
  } else {
    finalFolderName = buildFolderName(modelName, source);
    if (folderKey) setFolderMap(folderKey, finalFolderName);
  }

  holeBeschreibung(matchingTab?.id, source, folderKey).then((beschreibung) =>
    schreibeInfo(finalFolderName, { titel: modelName, quelle: source, adresse: folderKey, beschreibung }));

  // 7. Download abwickeln
  if (isZip) {
    // Cults: Der Link auf cults3d.com antwortet ohne die Sitzung des Browsers
    // mit 403. Er leitet aber auf eine signierte Adresse von
    // download.cults3d.com weiter (CloudFront, 15 Minuten gueltig), die keine
    // Cookies braucht - und die kennt Chrome hier schon als finalUrl.
    // Fehlt sie, lassen wir den Download lieber normal laufen, statt ihn
    // abzubrechen und dann an der Sperre zu scheitern.
    const zipUrl = abrufUrl;
    chrome.downloads.cancel(downloadItem.id);
    chrome.downloads.erase({ id: downloadItem.id });
    if (downloadQueue.some(item => item.url === zipUrl)) return;
    downloadQueue.push({ url: zipUrl, folderName: finalFolderName, imageUrl, source, tabId: matchingTab?.id });
    saveState();
    await setupOffscreenDocument();
    if (offscreenReady && downloadQueue.length > 0) processQueue();
  } else {
    chrome.downloads.cancel(downloadItem.id);
    chrome.downloads.erase({ id: downloadItem.id });
    const nameFromFile = sanitizePath(downloadItem.filename.split(/[\\/]/).pop());
    const rawFromUrl   = (() => { try { return decodeURIComponent(abrufUrl.split('/').pop().split('?')[0]); } catch { return abrufUrl.split('/').pop().split('?')[0]; } })();
    const nameFromUrl  = sanitizePath(rawFromUrl);
    const ext = nameFromUrl.match(/\.[^.]+$/)?.[0] || '';
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(nameFromUrl.replace(/\.[^.]+$/, ''));
    const cleanFileName = nameFromFile
      || (isUuid && modelName !== 'Model' ? modelName.replace(/[<>:"/\\|?*]/g, '_').trim() + ext : nameFromUrl)
      || 'file.stl';
    handledUrls.add(abrufUrl);
    // Fortschrittsband auf der Seite, wie bei den abgefangenen Downloads.
    meldeFortschritt(matchingTab?.id, { file: cleanFileName, state: 'laden' });
    if (await tryWriteToTarget(abrufUrl, `${finalFolderName}/${cleanFileName}`)) {
      handledUrls.delete(abrufUrl);
      meldeFortschritt(matchingTab?.id, { file: cleanFileName, state: 'fertig' });
    } else {
      chrome.downloads.download({
        url: abrufUrl,
        filename: `STL_Downloads/${finalFolderName}/${cleanFileName}`,
        conflictAction: 'uniquify',
        saveAs: false
      }, (downloadId) => {
        handledUrls.delete(abrufUrl);
        begleiteDownload(downloadId, matchingTab?.id, cleanFileName);
      });
    }
    if (imageUrl) downloadImage(imageUrl, finalFolderName);
    queueNotification(source, cleanFileName);
  }
});
