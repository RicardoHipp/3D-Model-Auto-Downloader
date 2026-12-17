// Eigener Zielordner über die File System Access API.
//
// Hintergrund: Hat der Nutzer in Chrome "Vor dem Download jeweils nachfragen"
// aktiviert, zeigt chrome.downloads.download für JEDE Datei einen Dialog – bei
// einem entpackten ZIP also zwanzig hintereinander. saveAs: false hilft nicht,
// die Browser-Einstellung hat Vorrang. Wählt der Nutzer hier dagegen einmal
// einen Ordner, schreiben wir direkt hinein und chrome.downloads wird für
// diesen Weg gar nicht mehr gebraucht.
//
// Gemessen (Spike 18.10.2026): Der Downloads-Ordner selbst ist von Chrome
// gesperrt, Unterordner darin sind erlaubt. Die Berechtigung überlebt einen
// Browser-Neustart, und der Service Worker darf ohne Nutzergeste schreiben.
//
// Wird von background.js (importScripts), offscreen.html und options.html
// gemeinsam genutzt.

const TARGET_DB = 'stl-downloader';
const TARGET_STORE = 'handles';
const TARGET_KEY = 'targetDir';

function targetOpenDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(TARGET_DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(TARGET_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function targetIdb(mode, fn) {
  return targetOpenDb().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(TARGET_STORE, mode);
    const req = fn(tx.objectStore(TARGET_STORE));
    tx.onerror = () => reject(tx.error);
    if (req) req.onsuccess = () => resolve(req.result);
    else tx.oncomplete = () => resolve();
  }));
}

// Verzeichnis-Handles sind strukturiert klonbar und gehören deshalb in
// IndexedDB – in chrome.storage würden sie zu einem leeren Objekt zerfallen.
async function saveTargetDir(handle) {
  await targetIdb('readwrite', store => store.put(handle, TARGET_KEY));
}

async function getTargetDir() {
  try {
    return (await targetIdb('readonly', store => store.get(TARGET_KEY))) || null;
  } catch {
    return null;
  }
}

async function clearTargetDir() {
  await targetIdb('readwrite', store => store.delete(TARGET_KEY));
}

/**
 * 'none'    – kein Ordner gewählt, es gilt der normale Weg über chrome.downloads
 * 'granted' – Ordner gewählt und beschreibbar
 * 'prompt'  – Ordner gewählt, Berechtigung muss per Klick erneuert werden
 */
async function targetDirStatus() {
  const handle = await getTargetDir();
  if (!handle) return { state: 'none', name: null };
  const perm = await ordnerRecht(handle, 'readwrite');
  // Haengt die Abfrage, ist der gespeicherte Ordner nicht mehr zu
  // gebrauchen - fuer den Nutzer dasselbe wie "kein Ordner gewaehlt": Er
  // soll ihn neu waehlen, und Downloads werden gestoppt statt still im
  // normalen Download-Ordner zu landen.
  if (perm === 'haengt') return { state: 'none', name: null };
  return { state: perm === 'granted' ? 'granted' : 'prompt', name: handle.name };
}

// Berechtigung fuer den gespeicherten Ordner, mit Zeitgrenze.
//
// Beobachtet am 23.11.2026: Der gespeicherte Ordner war noch da, aber jeder
// Zugriff darauf - queryPermission, Lesen, Schreiben - kam nie zurueck,
// weder im Service Worker noch auf der Einstellungsseite. Ohne Zeitgrenze
// wartete die Erweiterung endlos, die Seite gab nach ihrer Frist auf und lud
// selbst herunter, und die Einstellungsseite blieb bei "..." stehen.
// Rueckgabe: 'granted', 'prompt', 'denied' oder 'haengt'.
const ORDNER_FRIST_MS = 800;
async function ordnerRecht(handle, mode) {
  let uhr;
  const frist = new Promise((fertig) => { uhr = setTimeout(() => fertig('haengt'), ORDNER_FRIST_MS); });
  try {
    return await Promise.race([handle.queryPermission({ mode }), frist]);
  } catch {
    return 'prompt';
  } finally {
    clearTimeout(uhr);
  }
}

/**
 * Schreibt Daten unter einem relativen Pfad in den Zielordner und legt fehlende
 * Unterordner an. Gibt true zurück, wenn geschrieben wurde – sonst false, damit
 * der Aufrufer auf chrome.downloads zurückfallen kann.
 */
async function writeToTargetDir(relativePath, data) {
  const handle = await getTargetDir();
  if (!handle) return false;

  // Ohne Nutzergeste lässt sich nichts nachfordern. Ist die Berechtigung weg,
  // sauber aussteigen statt einen unbeantwortbaren Prompt zu erzwingen.
  if (await ordnerRecht(handle, 'readwrite') !== 'granted') return false;

  const parts = relativePath.split('/').filter(Boolean);
  const fileName = parts.pop();
  if (!fileName) return false;

  let dir = handle;
  for (const part of parts) {
    dir = await dir.getDirectoryHandle(part, { create: true });
  }
  const file = await dir.getFileHandle(fileName, { create: true });
  const writable = await file.createWritable();
  await writable.write(data);
  await writable.close();
  return true;
}

// Fuer viele Dateien auf einmal (Entpacken): Zielordner und Berechtigung
// werden einmal geholt statt fuer jede Datei, und schon angelegte
// Unterordner gemerkt. Gemerkt wird das Versprechen, nicht das Ergebnis -
// so legen zwei gleichzeitige Schreiber denselben Unterordner nicht doppelt
// an. Gibt null zurueck, wenn kein Ordner nutzbar ist; sonst eine Funktion
// schreibe(relativerPfad, daten).
async function zielordnerSchreiber() {
  const wurzel = await getTargetDir();
  if (!wurzel || await ordnerRecht(wurzel, 'readwrite') !== 'granted') return null;
  const ordner = new Map([['', Promise.resolve(wurzel)]]);
  const ordnerFuer = (pfad) => {
    if (!ordner.has(pfad)) {
      const schnitt = pfad.lastIndexOf('/');
      const eltern = schnitt < 0 ? '' : pfad.slice(0, schnitt);
      const name = pfad.slice(schnitt + 1);
      ordner.set(pfad, ordnerFuer(eltern).then((e) => e.getDirectoryHandle(name, { create: true })));
    }
    return ordner.get(pfad);
  };
  const schreibe = async (relativePath, data) => {
    const parts = relativePath.split('/').filter(Boolean);
    const fileName = parts.pop();
    if (!fileName) return false;
    const dir = await ordnerFuer(parts.join('/'));
    const writable = await (await dir.getFileHandle(fileName, { create: true })).createWritable();
    await writable.write(data);
    await writable.close();
    return true;
  };
  // Fuer grosse Archive (zip_strom.js), die Dateien als Datenstrom schreiben.
  schreibe.ordnerFuer = ordnerFuer;
  return schreibe;
}

// Gibt es die Datei im Zielordner schon? Wird gebraucht, um nichts zu
// ueberschreiben, was spaeter einmal von Hand ergaenzt wurde.
async function targetFileExists(relativePath) {
  try {
    const handle = await getTargetDir();
    if (!handle) return false;
    if (await ordnerRecht(handle, 'read') !== 'granted') return false;

    const parts = relativePath.split('/').filter(Boolean);
    const fileName = parts.pop();
    if (!fileName) return false;

    let dir = handle;
    for (const part of parts) dir = await dir.getDirectoryHandle(part);
    await dir.getFileHandle(fileName);
    return true;
  } catch {
    return false;          // Ordner oder Datei gibt es nicht
  }
}

// Inhalt einer Textdatei im Zielordner, oder null, wenn es sie nicht gibt
// oder sie nicht lesbar ist.
async function readTargetFile(relativePath) {
  try {
    const handle = await getTargetDir();
    if (!handle) return null;
    if (await ordnerRecht(handle, 'read') !== 'granted') return null;

    const parts = relativePath.split('/').filter(Boolean);
    const fileName = parts.pop();
    if (!fileName) return null;

    let dir = handle;
    for (const part of parts) dir = await dir.getDirectoryHandle(part);
    return await (await (await dir.getFileHandle(fileName)).getFile()).text();
  } catch {
    return null;
  }
}
