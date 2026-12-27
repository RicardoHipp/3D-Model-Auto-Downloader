// Importseite: aeltere Modellsammlungen in die Bibliothek holen.
//
// Ablauf in drei Schritten:
//   1. Ordner waehlen und durchsuchen. Gelesen werden nur die Angaben der
//      Dateien (Groesse, Aenderungszeit), Inhalte nur von kleinen
//      Begleittexten (README, Lizenz) und spaeter fuer die Vorschaubilder.
//   2. Pruefen: import_gruppen.js schlaegt vor, welche Dateien ein Modell
//      bilden. Hier laesst sich alles aendern - Dateien verschieben,
//      Gruppen zusammenlegen oder aufteilen, Titel und Tags setzen.
//   3. Kopieren in den Zielordner, je Modell ein Ordner nach dem Schema der
//      Downloads ("Titel_Quelle_Datum") mit info.txt und preview.
//
// In die Bibliothek wird kopiert: Chrome kann beim Kopieren das Dateidatum
// nicht mitnehmen, deshalb steht das Datum im Ordnernamen. Danach wandern
// die Originale in der Quelle in den Unterordner "Importiert" - so sieht man
// bei einer grossen Sammlung, was erledigt ist, und der naechste Import
// findet nur noch den Rest. Auf demselben Laufwerk ist das ein Umbenennen,
// das Dateidatum bleibt.
(() => {

const t = (key, subs) => chrome.i18n.getMessage(key, subs);
const IG = globalThis.ImportGruppen;

for (const el of document.querySelectorAll('[data-i18n]')) {
  const msg = t(el.dataset.i18n);
  if (msg) el.textContent = msg;
}
for (const el of document.querySelectorAll('[data-i18n-title]')) {
  const msg = t(el.dataset.i18nTitle);
  if (msg) { el.title = msg; el.setAttribute('aria-label', msg); }
}
for (const el of document.querySelectorAll('[data-i18n-ph]')) {
  const msg = t(el.dataset.i18nPh);
  if (msg) el.placeholder = msg;
}

const $ = (id) => document.getElementById(id);
const startEl = $('start'), fortEl = $('fortschritt'), pruefEl = $('pruefen'), ergEl = $('ergebnis');
const loseEl = $('loseFrage');
const listeEl = $('liste'), werkzeugeEl = $('werkzeuge'), zaehlerEl = $('zaehler');
const sucheEl = $('suche'), filterEl = $('filter'), plattformFilterEl = $('plattformFilter');

// Ab so vielen 3D-Dateien in einer Gruppe, die nicht aus einem Ordner kommt,
// lohnt ein zweiter Blick: Oft wurde nur vieles in einem Rutsch kopiert.
const GROSS_AB = 15;
const NAME_MAX = 80;
const ORDNER_MAX = 100;
// Vorschaubilder: so gross wie die Kachel in der Bibliothek braucht.
const BILD_PIXEL = 400;
// Kleine Bilder an jeder Datei: im Kaestchen 36 Pixel, beim Darueberfahren
// gross. Gezeichnet wird einmal in dieser Groesse.
const MINI_PIXEL = 200;
const ZEICHNEN_BIS = 80 * 1024 * 1024;     // groessere Dateien nicht zeichnen
const PAKETBILD_BIS = 200 * 1024 * 1024;   // 3MF fuer das eingebaute Bild lesen
const VORSCHAU_FRIST = 30000;
const TEXT_BIS = 200 * 1024;
const HASH_BIS = 512 * 1024 * 1024;
// Unterordner der Quelle fuer erledigte Dateien. Fester Name, nicht
// uebersetzt: Er steht auf der Platte und wird beim Einlesen uebersprungen.
const ERLEDIGT = 'Importiert';
let darfVerschieben = false;
// Zur Auswahl auf der Seite. Dieselben Namen wie beim Herunterladen, damit
// der Plattform-Filter der Bibliothek sie zusammen anzeigt.
const PLATTFORMEN = ['MakerWorld', 'Printables', 'Thingiverse', 'Cults3D'];

let quelle = null;          // gewaehlter Ordner
let gruppen = [];
let doppelte = [];          // { pfad, wie }
let zips = [];
const dateiNachId = new Map();
const gewaehlt = new Set();  // Datei-IDs
const markiert = new Set();  // Gruppen
let abbruch = false;
let laeuft = false;
let gruppenNummer = 0;

// --- Hilfen ---------------------------------------------------------------

function el(tag, klasse, text) {
  const e = document.createElement(tag);
  if (klasse) e.className = klasse;
  if (text != null) e.textContent = text;
  return e;
}

const sprache = navigator.language || 'de';
function groesse(bytes) {
  const f = (z, st) => z.toLocaleString(sprache, { maximumFractionDigits: st });
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1048576) return f(bytes / 1024, 0) + ' KB';
  if (bytes < 1073741824) return f(bytes / 1048576, 1) + ' MB';
  return f(bytes / 1073741824, 2) + ' GB';
}

function datumText(iso) {
  if (!iso) return '';
  const [j, m, tg] = iso.split('-');
  return `${tg}.${m}.${j}`;
}

function heute() {
  return IG.tagVon(Date.now());
}

// Wie offscreen.js/background.js: lange Namen kuerzen, mit Kennzeichen aus
// dem vollen Namen, damit zwei lange Namen mit gleichem Anfang verschieden
// bleiben. Die Endung bleibt.
function kappeName(name, max = NAME_MAX) {
  if (name.length <= max) return name;
  const punkt = name.lastIndexOf('.');
  const endung = punkt > 0 && name.length - punkt <= 10 ? name.slice(punkt) : '';
  let h = 0;
  for (const c of name) h = (Math.imul(h, 31) + c.codePointAt(0)) >>> 0;
  const kennung = '~' + h.toString(36).slice(0, 5);
  return name.slice(0, max - endung.length - kennung.length).trimEnd() + kennung + endung;
}

// Was Windows in Namen nicht mag: verbotene Zeichen, Punkt oder Leerzeichen
// am Ende, reservierte Geraetenamen.
function sauberName(name, ersatz = 'Modell') {
  let s = String(name || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim();
  s = s.replace(/[. ]+$/, '');
  if (!s) s = ersatz;
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(s)) s = '_' + s;
  return s;
}

const istModell = (d) => d.art === 'modell';
const modelleVon = (g) => g.dateien.filter(istModell);

function zeitVon(g) {
  const m = modelleVon(g);
  const zeiten = (m.length ? m : g.dateien).map((d) => d.zeit).filter(Boolean);
  return zeiten.length ? Math.min(...zeiten) : 0;
}

function zeige(abschnitt) {
  for (const e of [startEl, fortEl, loseEl, pruefEl, ergEl]) e.hidden = e !== abschnitt;
  werkzeugeEl.hidden = abschnitt !== pruefEl;
}

function fortschritt(text, anteil, detail = '') {
  $('fortschrittText').textContent = text;
  $('fortschrittBalken').style.width = anteil == null ? '0' : Math.round(anteil * 100) + '%';
  $('fortschrittDetail').textContent = detail;
}

class Abbruch extends Error {}
const pruefeAbbruch = () => { if (abbruch) throw new Abbruch('abgebrochen'); };

$('abbrechen').addEventListener('click', () => { abbruch = true; });

window.addEventListener('beforeunload', (e) => {
  const offen = gruppen.some((g) => g.an && !g.fertig);
  if (laeuft || offen) { e.preventDefault(); e.returnValue = ''; }
});

// --- Schritt 1: Ordner waehlen und durchsuchen -----------------------------

async function zielStatus() {
  const { state } = await targetDirStatus();
  const fehler = $('startFehler');
  if (state === 'none') {
    fehler.textContent = t('impNoTarget');
    fehler.hidden = false;
    $('einstellungen').hidden = false;
    $('waehlen').disabled = true;
  }
  return state;
}
zielStatus();

$('einstellungen').addEventListener('click', () => chrome.runtime.openOptionsPage());

$('waehlen').addEventListener('click', async () => {
  const fehler = $('startFehler');
  fehler.hidden = true;
  let handle;
  try {
    // Erst nur lesen. Schreibrecht (fuer "Importiert") wird beim Klick auf
    // "Importieren" erfragt - lehnt man es ab, wird trotzdem kopiert.
    handle = await showDirectoryPicker({ id: 'stlImport', mode: 'read' });
  } catch (e) {
    if (e.name !== 'AbortError') { fehler.textContent = e.message; fehler.hidden = false; }
    return;
  }

  const ziel = await getTargetDir();
  if (ziel) {
    // Die Bibliothek in sich selbst zu importieren ergaebe jedes Modell doppelt.
    let drin = null;
    try { drin = await ziel.resolve(handle); } catch { /* andere Platte */ }
    if (await handle.isSameEntry(ziel) || drin) {
      fehler.textContent = t('impInsideTarget');
      fehler.hidden = false;
      return;
    }
  }
  await einlesen(handle, ziel);
});

// Vor der Pruefliste: Was soll mit losen Dateien geschehen? Nur, wenn es
// welche gibt - im gewaehlten Ordner oder in Sammelkisten darunter.
function frageLose({ wurzel, kisten }) {
  if (!wurzel && !kisten) return Promise.resolve('auto');
  const zahlen = [];
  if (wurzel) zahlen.push(t('impLooseCount', [wurzel.toLocaleString(sprache), quelle.name]));
  if (kisten) zahlen.push(t('impLooseBoxes', [String(kisten)]));
  $('loseZahlen').textContent = zahlen.join(' ');
  for (const r of document.querySelectorAll('input[name="lose"]')) r.checked = r.value === 'auto';
  zeige($('loseFrage'));
  return new Promise((fertig) => {
    $('loseWeiter').onclick = () => {
      fertig(document.querySelector('input[name="lose"]:checked')?.value || 'auto');
    };
  });
}

async function einlesen(handle, ziel) {
  quelle = handle;
  abbruch = false;
  laeuft = true;
  zeige(fortEl);
  const dateien = [];
  const texte = new Map();
  let nOrdner = 0, nDateien = 0, zuletzt = 0;
  const melde = () => {
    const jetzt = performance.now();
    if (jetzt - zuletzt < 150) return;
    zuletzt = jetzt;
    fortschritt(t('impScanning'), null,
      t('impScanCount', [nOrdner.toLocaleString(sprache), nDateien.toLocaleString(sprache), dateien.length.toLocaleString(sprache)]));
  };

  async function lauf(ordner, rel) {
    for await (const [name, h] of ordner.entries()) {
      pruefeAbbruch();
      const pfad = rel ? rel + '/' + name : name;
      if (h.kind === 'directory') {
        if (IG.istUeberspringen(name)) continue;
        // Schon Importiertes aus einem frueheren Durchgang.
        if (!rel && name === ERLEDIGT) continue;
        // Liegt der Zielordner in der Quelle, wird er ausgelassen.
        if (ziel && await h.isSameEntry(ziel)) continue;
        nOrdner++;
        melde();
        await lauf(h, pfad);
        continue;
      }
      nDateien++;
      melde();
      const art = IG.artVon(name);
      if (art === 'andere') continue;
      let datei;
      try { datei = await h.getFile(); } catch { continue; }
      dateien.push({ pfad, groesse: datei.size, zeit: datei.lastModified, handle: h, eltern: ordner });
      if (IG.istBegleitText(name) && datei.size < TEXT_BIS) {
        try { texte.set(pfad, await datei.text()); } catch { /* dann ohne */ }
      }
    }
  }

  try {
    await lauf(handle, '');
    const eindeutig = await ohneDoppelte(dateien);
    await liesAngaben3mf(eindeutig);
    laeuft = false;
    const lose = await frageLose(IG.loseZaehlen(eindeutig));
    const ergebnis = IG.bildeGruppen(eindeutig, texte, { wurzelName: handle.name, lose });
    zips = ergebnis.zips;
    dateiNachId.clear();
    gruppen = ergebnis.gruppen.map((g) => {
      // Anfangs ist nichts zum Importieren gewaehlt - man schaltet ein, was
      // man haben will.
      const neu = { ...g, id: 'g' + (++gruppenNummer), an: false, vorschau: null, beschreibung: '' };
      for (const d of neu.dateien) d.gruppe = neu;
      angabenAus3mf(neu);
      return neu;
    });
    let id = 0;
    for (const g of gruppen) for (const d of g.dateien) { d.id = ++id; dateiNachId.set(d.id, d); }
    laeuft = false;
    zeigePruefung();
  } catch (e) {
    laeuft = false;
    zeige(startEl);
    if (!(e instanceof Abbruch)) {
      $('startFehler').textContent = t('impScanFailed', [e.message]);
      $('startFehler').hidden = false;
    }
  }
}

// --- Angaben aus 3MF-Dateien ---------------------------------------------------
//
// Bambu Studio und MakerWorld schreiben in ihre 3MF Titel, Designer, Lizenz,
// Datum und die Beschreibung der Modellseite, dazu oft ein Foto des Drucks
// (Auxiliaries/Model Pictures). Gelesen wird nur, was dafuer noetig ist: das
// Inhaltsverzeichnis am Ende der Datei und der Anfang von 3D/3dmodel.model,
// wo die Angaben vor den Netzen stehen. Auch eine 500-MB-Datei kostet so
// nur ein paar Kilobyte.

async function zipEintraege(datei) {
  const n = datei.size;
  const endeLaenge = Math.min(n, 65557 + 20);
  const ende = new DataView(await datei.slice(n - endeLaenge).arrayBuffer());
  let eocd = -1;
  for (let i = ende.byteLength - 22; i >= 0; i--) {
    if (ende.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return null;
  let vzGroesse = ende.getUint32(eocd + 12, true);
  let vzOrt = ende.getUint32(eocd + 16, true);
  if (vzOrt === 0xffffffff || vzGroesse === 0xffffffff) {
    const wegweiser = eocd - 20;
    if (wegweiser < 0 || ende.getUint32(wegweiser, true) !== 0x07064b50) return null;
    const ort64 = Number(ende.getBigUint64(wegweiser + 8, true));
    const z = new DataView(await datei.slice(ort64, ort64 + 56).arrayBuffer());
    vzGroesse = Number(z.getBigUint64(40, true));
    vzOrt = Number(z.getBigUint64(48, true));
  }
  if (vzGroesse > 32 * 1024 * 1024) return null;
  const vz = new DataView(await datei.slice(vzOrt, vzOrt + vzGroesse).arrayBuffer());
  const leser = new TextDecoder();
  const liste = [];
  let p = 0;
  while (p + 46 <= vz.byteLength && vz.getUint32(p, true) === 0x02014b50) {
    const methode = vz.getUint16(p + 10, true);
    let komp = vz.getUint32(p + 20, true);
    let roh = vz.getUint32(p + 24, true);
    const nl = vz.getUint16(p + 28, true), el2 = vz.getUint16(p + 30, true), kl = vz.getUint16(p + 32, true);
    let ort = vz.getUint32(p + 42, true);
    const name = leser.decode(new Uint8Array(vz.buffer, p + 46, nl));
    let e = p + 46 + nl;
    const eEnde = e + el2;
    while (e + 4 <= eEnde) {
      const id = vz.getUint16(e, true), len = vz.getUint16(e + 2, true);
      if (id === 1) {
        let q = e + 4;
        if (roh === 0xffffffff) { roh = Number(vz.getBigUint64(q, true)); q += 8; }
        if (komp === 0xffffffff) { komp = Number(vz.getBigUint64(q, true)); q += 8; }
        if (ort === 0xffffffff) ort = Number(vz.getBigUint64(q, true));
      }
      e += 4 + len;
    }
    liste.push({ name, methode, komp, roh, ort });
    p = eEnde + kl;
  }
  return liste;
}

async function eintragStrom(datei, e) {
  const kopf = new DataView(await datei.slice(e.ort, e.ort + 30).arrayBuffer());
  const anfang = e.ort + 30 + kopf.getUint16(26, true) + kopf.getUint16(28, true);
  const strom = datei.slice(anfang, anfang + e.komp).stream();
  return e.methode === 8 ? strom.pipeThrough(new DecompressionStream('deflate-raw')) : strom;
}

async function eintragBild(datei, e) {
  const typ = /\.png$/i.test(e.name) ? 'image/png' : /\.webp$/i.test(e.name) ? 'image/webp' : 'image/jpeg';
  const daten = await new Response(await eintragStrom(datei, e)).arrayBuffer();
  return new Blob([daten], { type: typ });
}

function xmlText(s) {
  return String(s || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
}

// Die Beschreibung steht als HTML im 3MF, und das noch einmal maskiert.
function htmlZuText(roh) {
  let s = xmlText(xmlText(roh));
  // MakerWorld setzt einen Werbeblock fuer die eigene Mitgliedschaft davor.
  s = s.replace(/<commercialme>[\s\S]*?<\/commercialme>/gi, '');
  s = s.replace(/<br\s*\/?>/gi, '\n').replace(/<li[^>]*>/gi, '• ')
    .replace(/<\/(p|div|li|h\d|tr|ul|ol)>/gi, '\n').replace(/<[^>]+>/g, '');
  s = xmlText(s).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return s.slice(0, 20000);
}

async function angaben3mf(datei) {
  const liste = await zipEintraege(datei);
  if (!liste) return null;
  const modell = liste.find((e) => e.name.toLowerCase() === '3d/3dmodel.model');
  let text = '';
  if (modell) {
    const leser = (await eintragStrom(datei, modell)).pipeThrough(new TextDecoderStream()).getReader();
    while (text.length < 2e6) {
      const { value, done } = await leser.read();
      if (done) break;
      text += value;
      if (/<resources[\s>]/.test(text)) break;
    }
    leser.cancel().catch(() => {});
  }
  const kopf = text.split(/<resources[\s>]/)[0];
  const werte = {};
  for (const m of kopf.matchAll(/<metadata\s+name="([^"]+)"\s*>([\s\S]*?)<\/metadata>/g)) {
    werte[m[1].toLowerCase()] = xmlText(m[2]).trim();
  }
  const bilder = liste.filter((e) => /^auxiliaries\/model pictures\/[^/]+\.(png|jpe?g|webp)$/i.test(e.name));
  const kleine = ['metadata/plate_1.png', 'auxiliaries/.thumbnails/thumbnail_middle.png',
    'auxiliaries/.thumbnails/thumbnail_3mf.png', 'metadata/thumbnail.png'];
  const kleinesBild = kleine.map((k) => liste.find((e) => e.name.toLowerCase() === k)).find(Boolean) || null;
  // Woran man eine 3MF von MakerWorld erkennt: die Benutzer-Nummer des
  // Designers und MakerWorlds eigener Werbeblock in der Beschreibung. Die
  // Adresse der Modellseite steht nicht darin.
  const vonMakerWorld = !!werte.designeruserid || /commercialme/i.test(xmlText(werte.description || ''));
  return {
    plattform: vonMakerWorld ? 'MakerWorld' : '',
    titel: werte.title || '',
    designer: werte.designer || '',
    lizenz: werte.license || '',
    beschreibung: werte.description ? htmlZuText(werte.description) : '',
    foto: bilder[0] || null,
    kleinesBild
  };
}

async function liesAngaben3mf(dateien) {
  const pakete = dateien.filter((d) => /\.3mf$/i.test(d.pfad));
  let n = 0;
  for (const d of pakete) {
    pruefeAbbruch();
    fortschritt(t('impReading3mf'), pakete.length ? n / pakete.length : 0, `${n} / ${pakete.length}`);
    n++;
    try { d.angaben = await angaben3mf(await d.handle.getFile()); } catch { d.angaben = null; }
  }
}

// Titel, Designer, Lizenz und Beschreibung aus den 3MF einer Gruppe. Der
// Titel nur, wenn alle 3MF dasselbe sagen - bei verschiedenen ist unklar,
// welcher gemeint ist.
function angabenAus3mf(g) {
  const angaben = modelleVon(g).map((d) => d.angaben).filter(Boolean);
  if (!angaben.length) return;
  const titel = [...new Set(angaben.map((a) => a.titel).filter(Boolean))];
  if (titel.length === 1) g.titel = titel[0];
  for (const a of angaben) {
    if (!g.quelle && a.plattform) g.quelle = a.plattform;
    if (!g.designer && a.designer) g.designer = a.designer;
    if (!g.lizenz && a.lizenz) g.lizenz = a.lizenz;
    if (!g.beschreibung && a.beschreibung) g.beschreibung = a.beschreibung;
  }
}

// Gleiche 3D-Dateien nur einmal: erst nach Groesse vorsortieren, nur bei
// gleicher Groesse den Inhalt vergleichen. Behalten wird die aelteste.
async function ohneDoppelte(dateien) {
  doppelte = [];
  const nachGroesse = new Map();
  for (const d of dateien) {
    if (IG.artVon(d.pfad) !== 'modell' || !d.groesse) continue;
    if (!nachGroesse.has(d.groesse)) nachGroesse.set(d.groesse, []);
    nachGroesse.get(d.groesse).push(d);
  }
  const kandidaten = [...nachGroesse.values()].filter((l) => l.length > 1);
  const gesamt = kandidaten.reduce((s, l) => s + l.length, 0);
  let geprueft = 0;
  const weg = new Set();
  for (const liste of kandidaten) {
    const nachHash = new Map();
    for (const d of liste) {
      pruefeAbbruch();
      fortschritt(t('impDuplicates'), gesamt ? geprueft / gesamt : 0,
        `${geprueft.toLocaleString(sprache)} / ${gesamt.toLocaleString(sprache)}`);
      geprueft++;
      if (d.groesse > HASH_BIS) continue;
      let schluessel;
      try {
        const puffer = await (await d.handle.getFile()).arrayBuffer();
        schluessel = [...new Uint8Array(await crypto.subtle.digest('SHA-256', puffer))]
          .map((b) => b.toString(16).padStart(2, '0')).join('');
      } catch { continue; }
      if (!nachHash.has(schluessel)) nachHash.set(schluessel, []);
      nachHash.get(schluessel).push(d);
    }
    for (const gleiche of nachHash.values()) {
      if (gleiche.length < 2) continue;
      gleiche.sort((a, b) => a.zeit - b.zeit || a.pfad.length - b.pfad.length);
      for (const d of gleiche.slice(1)) {
        weg.add(d);
        doppelte.push({ pfad: d.pfad, wie: gleiche[0].pfad, datei: d, original: gleiche[0] });
      }
    }
  }
  return dateien.filter((d) => !weg.has(d));
}

// --- Schritt 2: Pruefen ---------------------------------------------------

function zeigePruefung() {
  zeige(pruefEl);
  const hinweis = $('pruefHinweis');
  hinweis.textContent = t('impReviewHint') + ' ';
  const zusatz = (text, liste) => {
    if (!liste.length) return;
    const det = el('details');
    det.append(el('summary', null, text));
    const ul = el('ul');
    for (const z of liste.slice(0, 500)) ul.append(el('li', null, z));
    det.append(ul);
    hinweis.append(' · ', det);
  };
  zusatz(t('impDuplicatesSkipped', [String(doppelte.length)]), doppelte.map((d) => `${d.pfad}  =  ${d.wie}`));
  zusatz(t('impZipsSkipped', [String(zips.length)]), zips.map((z) => z.pfad));
  listeEl.textContent = '';
  for (const g of gruppen) listeEl.append(karte(g));
  plattformFilterFuellen();
  filtern();
  kopfZeile();
}

function kopfZeile() {
  const an = gruppen.filter((g) => g.an && !g.fertig);
  const n = an.reduce((s, g) => s + g.dateien.length, 0);
  zaehlerEl.textContent = t('impCounter', [String(gruppen.length), String(an.length), n.toLocaleString(sprache)]);
  $('importieren').disabled = !an.length || laeuft;
  $('importieren').textContent = t('impStartCount', [String(an.length)]);
  $('neueAusWahl').disabled = !gewaehlt.size;
  $('wahlWeg').disabled = !gewaehlt.size && !markiert.size;
  $('zusammen').disabled = markiert.size < 2;
  document.body.classList.toggle('markiertWas', markiert.size > 0);
  $('zusammen').textContent = markiert.size >= 2 ? t('impMergeMarkedCount', [String(markiert.size)]) : t('impMergeMarked');
}

function grundText(g) {
  if (g.grund !== 'ordner' && modelleVon(g).length >= GROSS_AB) return [t('impReasonBig'), 'gross'];
  const texte = {
    ordner: 'impReasonFolder', name: 'impReasonName', zeit: 'impReasonTime',
    beides: 'impReasonBoth', einzeln: 'impReasonSingle', hand: 'impReasonManual'
  };
  return [t(texte[g.grund] || 'impReasonManual'), g.grund];
}

const sichtbar = new IntersectionObserver((eintraege) => {
  for (const e of eintraege) {
    if (!e.isIntersecting) continue;
    const g = gruppen.find((x) => x.el === e.target);
    if (!g) continue;
    reiheVorschau(g, true);
    for (const d of g.dateien) reiheMini(d);
  }
}, { rootMargin: '400px' });

function karte(g) {
  const k = el('div', 'gruppe');
  g.el = k;
  k.classList.toggle('aus', !g.an);
  k.classList.toggle('markiert', markiert.has(g));
  k.classList.toggle('fertig', !!g.fertig);

  // Links das Bild, darauf oben links das Haekchen zum Zusammenlegen.
  const bildFach = el('div', 'bildFach');
  const bild = el('div', 'bild');
  if (g.vorschau?.url) {
    const img = el('img'); img.src = g.vorschau.url; img.alt = ''; bild.append(img);
  } else {
    bild.textContent = g.vorschauFehlt ? t('impNoPreview') : '…';
  }
  const markLabel = el('label', 'markieren');
  markLabel.title = t('impMarkHint');
  const mark = el('input');
  mark.type = 'checkbox';
  mark.checked = markiert.has(g);
  mark.addEventListener('change', () => {
    if (mark.checked) markiert.add(g); else markiert.delete(g);
    k.classList.toggle('markiert', mark.checked);
    document.body.classList.toggle('markiertWas', markiert.size > 0);
    kopfZeile();
  });
  markLabel.append(mark);
  bildFach.append(bild, markLabel);
  bild.title = t('impViewOpenHint');
  bild.addEventListener('dblclick', () => zeigeAnsicht(g));
  k.append(bildFach);

  const inhalt = el('div', 'inhalt');

  // Kopf: Titel wie eine Ueberschrift, rechts Herkunft der Gruppe, Datum und
  // der Schalter, ob importiert wird.
  const kopf = el('div', 'kopfZeile');
  const titel = el('input', 'titel');
  titel.type = 'text';
  titel.value = g.titel;
  titel.title = g.titel;
  titel.addEventListener('input', () => { g.titel = titel.value; });
  const [gt, gk] = grundText(g);
  const grund = el('span', 'grund ' + gk, gt);
  // Uhrzeit nur hier auf der Seite - im Ordnernamen steht nur das Datum.
  const uhrzeit = g.zeit && IG.tagVon(g.zeit) === g.datum
    ? ' ' + new Date(g.zeit).toLocaleTimeString(sprache, { hour: '2-digit', minute: '2-digit' }) : '';
  const datum = el('span', 'datum', datumText(g.datum) + uhrzeit);
  datum.title = t('impDateHint');
  kopf.append(titel, grund, datum);

  // Unter dem Bild: importieren ja/nein. Gewaehlte Karten bekommen einen
  // gruenen Rand, damit man beim Durchscrollen sieht, was mitkommt.
  const an = el('button', 'importKnopf');
  an.type = 'button';
  const zeigeAn = () => {
    an.classList.toggle('an', !!g.an);
    an.textContent = g.fertig ? '✓ ' + t('impDone') : (g.an ? '✓ ' : '+ ') + t('impImportThis');
    an.setAttribute('aria-pressed', String(!!g.an));
    k.classList.toggle('aus', !g.an);
    k.classList.toggle('an', !!g.an && !g.fertig);
  };
  an.disabled = !!g.fertig;
  an.addEventListener('click', () => {
    g.an = !g.an;
    zeigeAn();
    kopfZeile();
  });
  zeigeAn();
  bildFach.append(an);

  // Feste Feldzeile: Plattform | Tags | Adresse | Details
  const felder = el('div', 'felder');
  // Plattform immer sichtbar, als Auswahl - vorgeschlagen aus README oder
  // 3MF, umstellbar, "unbekannt" bleibt leer (Ordnername dann "..._Import_...").
  const plattform = el('select', 'plattform');
  plattform.title = t('impPlatformPh');
  const wahl = ['', ...PLATTFORMEN];
  if (g.quelle && !wahl.includes(g.quelle)) wahl.push(g.quelle);
  for (const q of wahl) {
    const o = el('option', null, q || t('impPlatformUnknown'));
    o.value = q;
    plattform.append(o);
  }
  plattform.value = g.quelle || '';
  plattform.classList.toggle('leer', !g.quelle);
  // Tags wie in der Bibliothek (tags.js): Kaertchen mit x, Feld fuer
  // neue, Enter oder Komma uebernimmt. Die schon vergebenen Tags - aus der
  // Bibliothek und aus den anderen Modellen hier - stehen beim Tippen
  // darunter zum Anklicken.
  const tagFach = el('div', 'tagFach');
  const tagKasten = el('div');
  tagFach.append(tagKasten);
  const tagVorschlaege = el('div');
  tagVorschlaege.hidden = true;
  const tagEin = tagEingabe(tagKasten, {
    stand: () => g.tags.map((tag) => ({ tag, teilweise: false })),
    vorschlaege: bekannteTags,
    hinzu: async (tag) => { if (!hatTag(g.tags, tag)) g.tags = [...g.tags, tag]; },
    weg: async (tag) => { g.tags = g.tags.filter((x) => tagSchluessel(x) !== tagSchluessel(tag)); },
    vorschlagOrt: tagVorschlaege
  });
  tagFach.addEventListener('focusin', (e) => {
    k.classList.add('tagsOffen');
    // Vorschlaege frisch: Inzwischen koennen anderswo Tags dazugekommen sein.
    if (e.target === tagEin.feld()) e.target.dispatchEvent(new Event('input'));
  });
  tagFach.addEventListener('focusout', (e) => {
    if (!k.contains(e.relatedTarget) || !e.relatedTarget?.closest('.tagFach, .tagVorschlaege')) {
      k.classList.remove('tagsOffen');
    }
  });
  const tags = tagFach;
  const adressFach = el('div', 'adressFach');
  const adresse = feld(g, 'adresse', t('impAddressPh'));
  // Ohne Adresse, aber von MakerWorld: Suche nach dem Titel, damit sich die
  // Modellseite von Hand finden und die Adresse hineinkopieren laesst. Die
  // Adresse wird erst beim Klick gebaut - der Titel kann sich ja aendern.
  const suche = el('a', 'suchLink', t('impSearchMakerWorld'));
  suche.target = '_blank';
  suche.rel = 'noopener noreferrer';
  suche.href = '#';
  suche.addEventListener('click', () => {
    suche.href = 'https://makerworld.com/search/models?keyword=' + encodeURIComponent(g.titel.trim());
  });
  const sucheZeigen = () => {
    suche.hidden = !(g.quelle === 'MakerWorld' && !g.adresse);
    adressFach.classList.toggle('mitSuche', !suche.hidden);
  };
  sucheZeigen();
  plattform.addEventListener('change', () => {
    g.quelle = plattform.value;
    plattform.classList.toggle('leer', !g.quelle);
    sucheZeigen();
  });
  adresse.addEventListener('input', sucheZeigen);
  adressFach.append(adresse, suche);
  const details = el('button', 'leise details', t('impMoreFields'));
  details.type = 'button';
  details.addEventListener('click', () => {
    k.classList.toggle('offen');
    details.textContent = t(k.classList.contains('offen') ? 'impLessFields' : 'impMoreFields');
  });
  // Steht schon etwas darin, zeigt der Knopf das an.
  details.classList.toggle('gefuellt', !!(g.designer || g.lizenz || g.beschreibung));
  felder.append(plattform, tags, adressFach, details, tagVorschlaege);

  const mehr = el('div', 'mehrAngaben');
  const beschreibung = el('textarea', 'beschreibung');
  beschreibung.rows = 4;
  beschreibung.placeholder = t('impDescriptionPh');
  beschreibung.value = g.beschreibung || '';
  beschreibung.addEventListener('input', () => { g.beschreibung = beschreibung.value; });
  mehr.append(feld(g, 'designer', t('impDesignerPh')),
    feld(g, 'lizenz', t('impLicensePh')), beschreibung);

  // Dateien, und am Ende der Zeile das Aufteilen.
  const dateiZeile = el('div', 'dateiZeile');
  const dateien = el('div', 'dateien');
  const sortiert = [...g.dateien].sort((a, b) =>
    (istModell(b) - istModell(a)) || a.name.localeCompare(b.name, sprache));
  for (const d of sortiert) dateien.append(dateiChip(d));
  dateiZeile.append(dateien);
  if (modelleVon(g).length > 1) {
    const akt = el('div', 'aktionen');
    for (const [text, art] of [[t('impSplitByName'), 'name'], [t('impSplitEach'), 'einzeln']]) {
      const b2 = el('button', 'leise', text);
      b2.type = 'button';
      b2.addEventListener('click', () => aufteilen(g, art));
      akt.append(b2);
    }
    dateiZeile.append(akt);
  }

  inhalt.append(kopf, felder, mehr, dateiZeile);
  k.append(inhalt);

  // Dateien hierher ziehen
  k.addEventListener('dragover', (e) => {
    if (!ziehIds) return;
    e.preventDefault();
    k.classList.add('ziel');
  });
  k.addEventListener('dragleave', (e) => {
    if (!k.contains(e.relatedTarget)) k.classList.remove('ziel');
  });
  k.addEventListener('drop', (e) => {
    e.preventDefault();
    k.classList.remove('ziel');
    if (ziehIds) verschiebe(ziehIds, g);
  });

  sichtbar.observe(k);
  return k;
}

// Alle bekannten Tags: die der Bibliothek (Zwischenspeicher in tags.js) und
// die hier vergebenen, in der zuerst gesehenen Schreibweise.
let bibliothekTags = [];
bibAlle().then((alle) => {
  bibliothekTags = alle.flatMap((m) => m.tags || []);
}).catch(() => {});

function bekannteTags() {
  const formen = new Map();
  for (const tag of [...bibliothekTags, ...gruppen.flatMap((g) => g.tags)]) {
    if (!formen.has(tagSchluessel(tag))) formen.set(tagSchluessel(tag), tag);
  }
  return [...formen.values()].sort((a, b) => a.localeCompare(b, sprache));
}

function feld(g, schluessel, platzhalter) {
  const f = el('input');
  f.type = 'text';
  f.placeholder = platzhalter;
  f.title = platzhalter;
  f.value = g[schluessel] || '';
  f.addEventListener('input', () => { g[schluessel] = f.value.trim(); });
  return f;
}

function knopf(text, tat) {
  const b = el('button', null, text);
  b.type = 'button';
  b.addEventListener('click', tat);
  return b;
}

let ziehIds = null;

function dateiChip(d) {
  const c = el('span', 'datei' + (istModell(d) ? '' : ' nebenbei') + (gewaehlt.has(d.id) ? ' gewaehlt' : ''));
  d.chip = c;
  const mini = el('span', 'mini');
  zeigeMini(d, mini);
  c.append(mini, el('span', 'name', d.name));
  c.addEventListener('mouseenter', (e) => grossZeigen(d, e));
  c.addEventListener('mousemove', (e) => grossZeigen(d, e));
  c.addEventListener('mouseleave', () => { grossEl.hidden = true; });
  c.append(el('span', 'gr', groesse(d.groesse)));
  const ansehbar = /\.(stl|3mf)$/i.test(d.name);
  c.title = d.pfad + '\n' + new Date(d.zeit).toLocaleString(sprache)
    + (ansehbar ? '\n' + t('impViewOpenHint') : '');
  c.draggable = true;
  c.addEventListener('dblclick', (e) => {
    e.preventDefault();
    // Die zwei Klicks davor haben die Auswahl hin und zurueck geschaltet.
    zeigeAnsicht(d.gruppe, d);
  });
  c.addEventListener('click', () => {
    if (gewaehlt.has(d.id)) gewaehlt.delete(d.id); else gewaehlt.add(d.id);
    c.classList.toggle('gewaehlt', gewaehlt.has(d.id));
    kopfZeile();
  });
  c.addEventListener('dragstart', (e) => {
    grossEl.hidden = true;
    ziehIds = gewaehlt.has(d.id) ? [...gewaehlt] : [d.id];
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', d.name);
    document.body.classList.add('zieht');
  });
  c.addEventListener('dragend', () => {
    ziehIds = null;
    document.body.classList.remove('zieht');
    for (const z of document.querySelectorAll('.ziel')) z.classList.remove('ziel');
  });
  return c;
}

// Beim Ziehen automatisch scrollen: Nahe am oberen Rand (unter dem
// Kopf) oder am unteren Rand laeuft die Liste mit - je naeher am Rand,
// desto schneller. So erreicht man auch Modelle, die weit weg stehen.
// Ueber der Ablage "neues Modell" unten wird nicht gescrollt.
const ROLL_ZONE = 90;
const ROLL_MAX = 28;
let rollTempo = 0;
let rollLaeuft = false;

document.addEventListener('dragover', (e) => {
  if (!ziehIds) return;
  if (neuZone.contains(e.target)) { rollTempo = 0; return; }
  const oben = document.querySelector('header').getBoundingClientRect().bottom;
  let anteil = 0;
  if (e.clientY < oben + ROLL_ZONE) anteil = -(1 - Math.max(0, e.clientY - oben) / ROLL_ZONE);
  else if (e.clientY > innerHeight - ROLL_ZONE) anteil = 1 - Math.max(0, innerHeight - e.clientY) / ROLL_ZONE;
  rollTempo = Math.round(anteil * ROLL_MAX);
  if (rollTempo && !rollLaeuft) {
    rollLaeuft = true;
    const schritt = () => {
      if (!ziehIds || !rollTempo) { rollLaeuft = false; return; }
      scrollBy(0, rollTempo);
      requestAnimationFrame(schritt);
    };
    requestAnimationFrame(schritt);
  }
});
document.addEventListener('dragend', () => { rollTempo = 0; });
document.addEventListener('drop', () => { rollTempo = 0; });

const neuZone = $('neuZone');
neuZone.addEventListener('dragover', (e) => { if (ziehIds) { e.preventDefault(); neuZone.classList.add('ziel'); } });
neuZone.addEventListener('dragleave', () => neuZone.classList.remove('ziel'));
neuZone.addEventListener('drop', (e) => {
  e.preventDefault();
  neuZone.classList.remove('ziel');
  if (ziehIds) verschiebe(ziehIds, null);
});

$('neueAusWahl').addEventListener('click', () => verschiebe([...gewaehlt], null));
$('wahlWeg').addEventListener('click', () => {
  gewaehlt.clear();
  const alt = [...markiert];
  markiert.clear();
  for (const e of document.querySelectorAll('.datei.gewaehlt')) e.classList.remove('gewaehlt');
  for (const g of alt) neuZeichnen(g);
  kopfZeile();
});
$('zusammen').addEventListener('click', () => zusammenlegen());
$('alleAn').addEventListener('click', () => alleSetzen(true));
$('alleAus').addEventListener('click', () => alleSetzen(false));
sucheEl.addEventListener('input', filtern);
filterEl.addEventListener('change', filtern);
plattformFilterEl.addEventListener('change', filtern);

// Plattform-Filter: die festen Plattformen, dazu was sonst in den Gruppen
// steht, und "unbekannt".
const UNBEKANNT = '\u0000unbekannt';
function plattformFilterFuellen() {
  const vorher = plattformFilterEl.value;
  while (plattformFilterEl.options.length > 1) plattformFilterEl.remove(1);
  const weitere = [...new Set(gruppen.map((g) => g.quelle).filter((q) => q && !PLATTFORMEN.includes(q)))].sort();
  for (const q of [...PLATTFORMEN, ...weitere, UNBEKANNT]) {
    const o = el('option', null, q === UNBEKANNT ? t('impPlatformUnknown') : q);
    o.value = q;
    plattformFilterEl.append(o);
  }
  plattformFilterEl.value = [...plattformFilterEl.options].some((o) => o.value === vorher) ? vorher : '';
}

function alleSetzen(wert) {
  // Nur die gerade sichtbaren - so laesst sich etwa "Einzelne Dateien" auf
  // einen Schlag abwaehlen.
  for (const g of gruppen) {
    if (g.fertig || g.el?.hidden) continue;
    g.an = wert;
    neuZeichnen(g);
  }
  kopfZeile();
}

function passt(g) {
  const f = filterEl.value;
  const n = modelleVon(g).length;
  if (f === 'mehrere' && n < 2) return false;
  if (f === 'gross' && !(g.grund !== 'ordner' && n >= GROSS_AB)) return false;
  if (f === 'einzeln' && n !== 1) return false;
  if (f === 'ordner' && g.grund !== 'ordner') return false;
  if (f === 'an' && !(g.an && !g.fertig)) return false;
  const pf = plattformFilterEl.value;
  if (pf === UNBEKANNT ? !!g.quelle : pf && g.quelle !== pf) return false;
  if (f === 'aus' && g.an) return false;
  const s = sucheEl.value.trim().toLowerCase();
  if (!s) return true;
  return g.titel.toLowerCase().includes(s) || g.tags.some((x) => x.toLowerCase().includes(s))
    || g.dateien.some((d) => d.pfad.toLowerCase().includes(s));
}

function filtern() {
  for (const g of gruppen) if (g.el) g.el.hidden = !passt(g);
}

function neuZeichnen(g) {
  if (!g.el) return;
  const alt = g.el;
  sichtbar.unobserve(alt);
  const neu = karte(g);
  neu.hidden = !passt(g);
  alt.replaceWith(neu);
}

function entferneGruppe(g) {
  gruppen = gruppen.filter((x) => x !== g);
  markiert.delete(g);
  if (g.el) { sichtbar.unobserve(g.el); g.el.remove(); }
}

function neueGruppe(dateien, vorlage) {
  const nachGroesse = [...dateien].filter(istModell).sort((a, b) => b.groesse - a.groesse);
  const g = {
    id: 'g' + (++gruppenNummer), dateien: [], an: !!vorlage?.an, vorschau: null, grund: 'hand',
    titel: IG.titelFuer((nachGroesse.length ? nachGroesse : dateien).map((d) => d.name)),
    tags: [...(vorlage?.tags || [])], ordner: vorlage?.ordner || '',
    // Teile eines Ordners teilen sich dessen Herkunft.
    quelle: vorlage?.grund === 'ordner' ? vorlage.quelle : '',
    adresse: vorlage?.grund === 'ordner' ? vorlage.adresse : '',
    designer: vorlage?.grund === 'ordner' ? vorlage.designer : '',
    lizenz: vorlage?.grund === 'ordner' ? vorlage.lizenz : '',
    beschreibung: vorlage?.grund === 'ordner' ? vorlage.beschreibung : ''
  };
  return g;
}

function einordnen(neu, nach) {
  const i = gruppen.indexOf(nach);
  gruppen.splice(i < 0 ? gruppen.length : i + 1, 0, neu);
  const k = karte(neu);
  if (nach?.el?.isConnected) nach.el.after(k); else listeEl.append(k);
}

function datumNeu(g) {
  g.zeit = zeitVon(g);
  g.datum = g.zeit ? IG.tagVon(g.zeit) : g.datum;
}

// Vorschaubild verwerfen, wenn seine Datei nicht mehr in der Gruppe liegt.
function vorschauPruefen(g) {
  if (g.vorschau && !g.dateien.some((d) => d.id === g.vorschau.von)) {
    URL.revokeObjectURL(g.vorschau.url);
    g.vorschau = null;
    g.vorschauFehlt = false;
  }
}

// Dateien in eine Gruppe verschieben; ziel null: neue Gruppe.
function verschiebe(ids, ziel) {
  const dateien = ids.map((id) => dateiNachId.get(id)).filter((d) => d && d.gruppe !== ziel && !d.gruppe.fertig);
  if (!dateien.length) return;
  const herkunft = new Set(dateien.map((d) => d.gruppe));
  const erste = dateien[0].gruppe;
  let neu = false;
  if (!ziel) {
    ziel = neueGruppe(dateien, erste);
    neu = true;
  }
  for (const d of dateien) {
    d.gruppe.dateien = d.gruppe.dateien.filter((x) => x !== d);
    ziel.dateien.push(d);
    d.gruppe = ziel;
  }
  for (const g of herkunft) {
    // Keine 3D-Datei mehr darin: Bilder und Texte gehen mit, die Gruppe weg.
    if (!g.dateien.some(istModell)) {
      for (const d of g.dateien) { ziel.dateien.push(d); d.gruppe = ziel; }
      g.dateien = [];
    }
  }
  datumNeu(ziel);
  vorschauPruefen(ziel);
  if (neu) angabenAus3mf(ziel);
  if (neu) einordnen(ziel, erste); else neuZeichnen(ziel);
  for (const g of herkunft) {
    if (!g.dateien.length) { entferneGruppe(g); continue; }
    datumNeu(g);
    vorschauPruefen(g);
    neuZeichnen(g);
  }
  gewaehlt.clear();
  for (const e of document.querySelectorAll('.datei.gewaehlt')) e.classList.remove('gewaehlt');
  kopfZeile();
}

function zusammenlegen() {
  const liste = gruppen.filter((g) => markiert.has(g) && !g.fertig);
  if (liste.length < 2) return;
  const [ziel, ...rest] = liste;
  for (const g of rest) {
    for (const d of g.dateien) { ziel.dateien.push(d); d.gruppe = ziel; }
    ziel.tags = [...new Set([...ziel.tags, ...g.tags])];
    for (const k of ['quelle', 'adresse', 'designer', 'lizenz', 'beschreibung']) if (!ziel[k] && g[k]) ziel[k] = g[k];
    g.dateien = [];
    entferneGruppe(g);
  }
  if (ziel.grund !== 'ordner') ziel.grund = 'hand';
  markiert.clear();
  datumNeu(ziel);
  neuZeichnen(ziel);
  ziel.el?.scrollIntoView({ block: 'nearest' });
  kopfZeile();
}

// Eine Gruppe aufteilen: nach Namen (ohne die Zeit) oder jede 3D-Datei
// einzeln. Bilder und Texte bleiben beim ersten Teil.
function aufteilen(g, art) {
  const modelle = modelleVon(g);
  const rest = g.dateien.filter((d) => !istModell(d));
  const teile = art === 'name'
    ? IG.teileLose(modelle, { mitZeit: false }).map(({ idx }) => idx.map((i) => modelle[i]))
    : modelle.map((d) => [d]);
  if (teile.length < 2) {
    const k = g.el?.querySelector('.grund');
    if (k) { k.textContent = t('impNothingToSplit'); k.className = 'grund'; }
    return;
  }
  teile.sort((a, b) => b.length - a.length);
  const [erstes, ...weitere] = teile;
  g.dateien = [...erstes, ...rest];
  g.titel = IG.titelFuer([...erstes].sort((a, b) => b.groesse - a.groesse).map((d) => d.name));
  if (g.grund !== 'ordner') g.grund = 'hand';
  datumNeu(g);
  vorschauPruefen(g);
  neuZeichnen(g);
  let nach = g;
  for (const teil of weitere) {
    const neu = neueGruppe(teil, g);
    for (const d of teil) { neu.dateien.push(d); d.gruppe = neu; }
    datumNeu(neu);
    angabenAus3mf(neu);
    einordnen(neu, nach);
    nach = neu;
  }
  kopfZeile();
}

// --- Kleine Bilder an den Dateien -------------------------------------------

const grossEl = el('div', 'grossBild');
grossEl.hidden = true;
document.body.append(grossEl);

function zeigeMini(d, ort) {
  ort.textContent = '';
  if (d.mini?.url) {
    const img = el('img'); img.src = d.mini.url; img.alt = ''; ort.append(img);
  } else {
    // Bis das Bild da ist (oder wenn keins entsteht): die Endung.
    ort.textContent = IG.endungVon(d.name).slice(1, 5).toUpperCase();
    ort.classList.add('text');
  }
}

function grossZeigen(d, e) {
  if (!d.mini?.url || ziehIds) { grossEl.hidden = true; return; }
  if (grossEl.dataset.id !== String(d.id)) {
    grossEl.dataset.id = String(d.id);
    grossEl.textContent = '';
    const img = el('img'); img.src = d.mini.url; img.alt = '';
    grossEl.append(img, el('div', null, d.name));
    if (/\.(stl|3mf)$/i.test(d.name)) grossEl.append(el('div', 'hilfe', t('impViewOpenHint')));
  }
  grossEl.hidden = false;
  // Neben den Mauszeiger, aber nicht ueber den Fensterrand hinaus.
  const b = grossEl.offsetWidth, h = grossEl.offsetHeight;
  let x = e.clientX + 16, y = e.clientY + 16;
  if (x + b > innerWidth - 8) x = e.clientX - b - 16;
  if (y + h > innerHeight - 8) y = e.clientY - h - 16;
  grossEl.style.left = Math.max(8, x) + 'px';
  grossEl.style.top = Math.max(8, y) + 'px';
}

function setzeMini(d, blob) {
  if (d.mini || !blob) return;
  d.mini = { blob, url: URL.createObjectURL(blob) };
  const ort = d.chip?.isConnected && d.chip.querySelector('.mini');
  if (ort) { ort.classList.remove('text'); zeigeMini(d, ort); }
}

const miniSchlange = [];

function reiheMini(d) {
  if (d.mini || d.miniFehlt || d.miniInSchlange) return;
  if (d.art !== 'modell' && d.art !== 'bild') return;
  d.miniInSchlange = true;
  miniSchlange.push(d);
  if (!vorschauLaeuft) naechsteVorschau();
}

async function macheMini(d) {
  try {
    if (d.art === 'bild') {
      if (d.groesse < 30 * 1024 * 1024) setzeMini(d, await verkleinert(await d.handle.getFile(), MINI_PIXEL));
    } else if (d.angaben?.kleinesBild) {
      setzeMini(d, await verkleinert(await eintragBild(await d.handle.getFile(), d.angaben.kleinesBild), MINI_PIXEL));
    } else if (/\.3mf$/i.test(d.name) && d.groesse < PAKETBILD_BIS) {
      const bild = await bild3mf(liesZip(await (await d.handle.getFile()).arrayBuffer()));
      if (bild?.blob) setzeMini(d, await verkleinert(bild.blob, MINI_PIXEL));
    }
    if (!d.mini && /\.(stl|3mf)$/i.test(d.name) && d.groesse > 0 && d.groesse < ZEICHNEN_BIS) {
      const puffer = await (await d.handle.getFile()).arrayBuffer();
      const netze = await liesNebenher(/\.3mf$/i.test(d.name) ? '3mf' : 'stl', puffer);
      if (netze?.length) setzeMini(d, await erzeugeVorschau(netze, MINI_PIXEL));
    }
  } catch { /* dann bleibt die Endung stehen */ }
  if (!d.mini) d.miniFehlt = true;
}

// --- 3D-Ansicht (Doppelklick) -------------------------------------------------
//
// Derselbe Betrachter wie auf der Modellseite (model_view.js): ziehen zum
// Drehen, rechts ziehen zum Schieben, Rad zum Zoomen. Oben die 3D-Dateien
// der Gruppe zum Umschalten.

const ansichtEl = $('ansicht');
const ANSICHT_BIS = 1024 * 1024 * 1024;
let betrachter = null;
let ansichtLauf = 0;

let ansichtListe = [];
let ansichtStelle = 0;

$('ansichtZu').addEventListener('click', () => ansichtEl.close());
// Blaettern: Pfeile links und rechts, auch mit den Pfeiltasten. Am Ende
// geht es vorn wieder los.
function blaettern(schritt) {
  if (ansichtListe.length < 2) return;
  ansichtStelle = (ansichtStelle + schritt + ansichtListe.length) % ansichtListe.length;
  waehleInAnsicht(ansichtStelle);
}
$('ansichtZurueck').addEventListener('click', () => blaettern(-1));
$('ansichtVor').addEventListener('click', () => blaettern(1));
ansichtEl.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowLeft') { e.preventDefault(); blaettern(-1); }
  if (e.key === 'ArrowRight') { e.preventDefault(); blaettern(1); }
});

function waehleInAnsicht(stelle) {
  ansichtStelle = stelle;
  const reiter = $('ansichtDateien').children;
  for (let i = 0; i < reiter.length; i++) reiter[i].classList.toggle('an', i === stelle);
  reiter[stelle]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  ladeInAnsicht(ansichtListe[stelle]);
}
ansichtEl.addEventListener('click', (e) => { if (e.target === ansichtEl) ansichtEl.close(); });

function zeigeAnsicht(g, datei = null) {
  if (!g) return;
  grossEl.hidden = true;
  const modelle = modelleVon(g).sort((a, b) => b.groesse - a.groesse);
  if (!modelle.length) return;
  $('ansichtTitel').textContent = g.titel;
  const reiter = $('ansichtDateien');
  reiter.textContent = '';
  const wahl = datei && istModell(datei) ? datei
    : modelle.find((d) => /\.(stl|3mf)$/i.test(d.name)) || modelle[0];
  ansichtListe = modelle;
  modelle.forEach((d, i) => {
    const b = el('button', 'reiter', d.name);
    b.type = 'button';
    b.title = d.pfad;
    b.addEventListener('click', () => waehleInAnsicht(i));
    reiter.append(b);
  });
  reiter.hidden = modelle.length < 2;
  $('ansichtZurueck').hidden = $('ansichtVor').hidden = modelle.length < 2;
  if (!ansichtEl.open) ansichtEl.showModal();
  waehleInAnsicht(modelle.indexOf(wahl));
}

async function ladeInAnsicht(d) {
  const lauf = ++ansichtLauf;
  const hinweis = $('ansichtHinweis');
  const buehne = $('ansichtBuehne');
  const melde = (text) => { hinweis.textContent = text; hinweis.hidden = !text; };
  if (!/\.(stl|3mf)$/i.test(d.name)) { melde(t('impViewUnsupported')); return; }
  if (d.groesse > ANSICHT_BIS) { melde(t('impViewTooBig')); return; }
  if (!betrachter) {
    const leinwand = document.createElement('canvas');
    buehne.prepend(leinwand);
    try {
      betrachter = new Betrachter(leinwand);
    } catch {
      leinwand.remove();
      melde(t('impViewNoWebgl'));
      return;
    }
  }
  melde(t('impViewLoading'));
  try {
    const puffer = await (await d.handle.getFile()).arrayBuffer();
    const netze = await liesNebenher(/\.3mf$/i.test(d.name) ? '3mf' : 'stl', puffer,
      { welcher: 'ansicht', fristMs: 5 * 60 * 1000 });
    if (lauf !== ansichtLauf) return;    // inzwischen eine andere Datei gewaehlt
    if (!netze?.length) { melde(t('impViewFailed')); return; }
    betrachter.setzeNetze(netze);
    melde('');
  } catch {
    if (lauf === ansichtLauf) melde(t('impViewFailed'));
  }
}

// --- Vorschaubilder ---------------------------------------------------------
//
// Reihenfolge: preview.* aus dem Ordner, sonst ein Bild aus der Gruppe, sonst
// das Bild im 3MF-Paket, sonst die groesste 3D-Datei zeichnen. Eins nach dem
// anderen; sichtbare Gruppen zuerst.

const schlange = [];
let vorschauLaeuft = false;

function reiheVorschau(g, vorn) {
  if (g.vorschau || g.vorschauFehlt || g.inSchlange) return;
  g.inSchlange = true;
  if (vorn) schlange.unshift(g); else schlange.push(g);
  if (!vorschauLaeuft) naechsteVorschau();
}

async function naechsteVorschau() {
  vorschauLaeuft = true;
  while (schlange.length || miniSchlange.length) {
    if (laeuft) break;     // waehrend des Kopierens nicht nebenher lesen
    if (schlange.length) {
      const g = schlange.shift();
      g.inSchlange = false;
      if (!gruppen.includes(g) || g.vorschau || g.vorschauFehlt) continue;
      await macheVorschau(g);
      continue;
    }
    const d = miniSchlange.shift();
    d.miniInSchlange = false;
    if (d.mini || d.miniFehlt) continue;
    // Nur, solange die Datei noch auf dem Bildschirm oder nah dran ist.
    if (d.chip?.isConnected && !nahSichtbar(d.chip)) continue;
    await macheMini(d);
  }
  vorschauLaeuft = false;
}

function nahSichtbar(e) {
  const r = e.getBoundingClientRect();
  return r.bottom > -600 && r.top < innerHeight + 600 && !e.closest('[hidden]');
}

async function macheVorschau(g) {
  if (g.vorschau || g.vorschauFehlt) return g.vorschau;
  let ergebnis = null;
  try {
    ergebnis = await vorschauAusBild(g) || await vorschauAus3mf(g) || await vorschauGezeichnet(g);
  } catch { /* dann ohne Bild */ }
  if (!gruppen.includes(g)) return null;
  if (ergebnis) {
    g.vorschau = { ...ergebnis, url: URL.createObjectURL(ergebnis.blob) };
  } else {
    g.vorschauFehlt = true;
  }
  const bild = g.el?.querySelector('.bild');
  if (bild) {
    bild.textContent = '';
    if (g.vorschau) {
      const img = el('img'); img.src = g.vorschau.url; img.alt = ''; bild.append(img);
    } else {
      bild.textContent = t('impNoPreview');
    }
  }
  return g.vorschau;
}

async function verkleinert(datei, pixel = BILD_PIXEL) {
  const voll = await createImageBitmap(datei);
  const mass = Math.min(1, pixel / Math.max(voll.width, voll.height));
  const b = Math.max(1, Math.round(voll.width * mass));
  const h = Math.max(1, Math.round(voll.height * mass));
  const leinwand = new OffscreenCanvas(b, h);
  leinwand.getContext('2d').drawImage(voll, 0, 0, b, h);
  voll.close();
  return await leinwand.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
}

async function vorschauAusBild(g) {
  const bilder = g.dateien.filter((d) => d.art === 'bild' && d.groesse < 30 * 1024 * 1024);
  if (!bilder.length) return null;
  const preview = bilder.find((d) => /^preview\./i.test(d.name));
  const wahl = preview || [...bilder].sort((a, b) => b.groesse - a.groesse)[0];
  const blob = await verkleinert(await wahl.handle.getFile());
  setzeMini(wahl, await verkleinert(blob, MINI_PIXEL));
  return { blob, von: wahl.id };
}

async function vorschauAus3mf(g) {
  // Erst ein echtes Foto des Drucks, dann das Bild der Druckplatte.
  for (const art of ['foto', 'kleinesBild']) {
    for (const d of modelleVon(g)) {
      const e = d.angaben?.[art];
      if (!e) continue;
      try {
        const blob = await verkleinert(await eintragBild(await d.handle.getFile(), e));
        if (art === 'kleinesBild') setzeMini(d, await verkleinert(blob, MINI_PIXEL));
        return { blob, von: d.id };
      } catch { /* naechstes */ }
    }
  }
  const pakete = modelleVon(g).filter((d) => /\.3mf$/i.test(d.name) && d.groesse < PAKETBILD_BIS);
  for (const d of pakete.sort((a, b) => a.groesse - b.groesse)) {
    try {
      const zip = liesZip(await (await d.handle.getFile()).arrayBuffer());
      const bild = await bild3mf(zip);
      if (bild?.blob) {
        const blob = await verkleinert(bild.blob);
        setzeMini(d, await verkleinert(blob, MINI_PIXEL));
        return { blob, von: d.id };
      }
    } catch { /* naechstes */ }
  }
  return null;
}

async function vorschauGezeichnet(g) {
  const kandidaten = modelleVon(g)
    .filter((d) => /\.(stl|3mf)$/i.test(d.name) && d.groesse > 0 && d.groesse < ZEICHNEN_BIS)
    .sort((a, b) => b.groesse - a.groesse);
  for (const d of kandidaten.slice(0, 2)) {
    try {
      const puffer = await (await d.handle.getFile()).arrayBuffer();
      const netze = await liesNebenher(/\.3mf$/i.test(d.name) ? '3mf' : 'stl', puffer);
      if (!netze?.length) continue;
      const blob = await erzeugeVorschau(netze, BILD_PIXEL);
      // Dieselben Netze gleich fuer das kleine Bild an der Datei - sonst
      // wuerde die groesste Datei der Gruppe zweimal gelesen.
      if (!d.mini) setzeMini(d, await erzeugeVorschau(netze, MINI_PIXEL));
      if (blob) return { blob, von: d.id };
    } catch { /* naechste Datei */ }
  }
  return null;
}

// Lesen im eigenen Faden, wie auf der Modellseite (model_lesen_worker.js).
// Haengt eine Datei, wird der Arbeiter nach der Frist neu gestartet.
// Zwei Arbeiter: einer fuer die Vorschaubilder, einer fuer die 3D-Ansicht -
// so wartet das per Doppelklick geoeffnete Modell nicht hinter den Bildern.
const leser = { bilder: null, ansicht: null };
let leseNummer = 0;

function entpackeCodes(netze) {
  for (const n of netze) {
    const p = n.teilungCode;
    if (!p || Array.isArray(p)) continue;
    const codes = new Array(p.anfang.length - 1);
    for (let i = 0; i < codes.length; i++) codes[i] = p.alle.subarray(p.anfang[i], p.anfang[i + 1]);
    n.teilungCode = codes;
  }
  return netze;
}

function liesNebenher(art, puffer, { welcher = 'bilder', fristMs = VORSCHAU_FRIST } = {}) {
  if (!leser[welcher]) {
    leser[welcher] = { worker: new Worker('model_lesen_worker.js'), wartende: new Map() };
    const l = leser[welcher];
    l.worker.onmessage = ({ data }) => {
      const w = l.wartende.get(data.nummer);
      if (!w) return;
      l.wartende.delete(data.nummer);
      if (data.fehler) w.fehler(new Error(data.fehler));
      else w.fertig(Object.assign(entpackeCodes(data.netze), data.zusatz));
    };
    l.worker.onerror = (e) => {
      for (const w of l.wartende.values()) w.fehler(new Error(e.message || 'Fehler'));
      l.wartende.clear();
    };
  }
  const l = leser[welcher];
  const nummer = ++leseNummer;
  return new Promise((fertig, fehler) => {
    const frist = setTimeout(() => {
      // Haengt: Arbeiter beenden, der naechste Auftrag startet einen neuen.
      l.worker.terminate();
      for (const w of l.wartende.values()) w.fehler(new Error('Zeit abgelaufen'));
      l.wartende.clear();
      if (leser[welcher] === l) leser[welcher] = null;
    }, fristMs);
    l.wartende.set(nummer, {
      fertig: (x) => { clearTimeout(frist); fertig(x); },
      fehler: (x) => { clearTimeout(frist); fehler(x); }
    });
    l.worker.postMessage({ nummer, art, puffer }, [puffer]);
  });
}

// --- Schritt 3: Importieren -------------------------------------------------

$('importieren').addEventListener('click', importieren);
$('zurBibliothek').addEventListener('click', () => { location.href = chrome.runtime.getURL('library.html'); });
$('zurueckZurListe').addEventListener('click', () => {
  zeige(pruefEl);
  for (const g of gruppen) neuZeichnen(g);
  kopfZeile();
});

async function importieren() {
  const auswahl = gruppen.filter((g) => g.an && !g.fertig && g.dateien.length);
  if (!auswahl.length) return;
  const ziel = await getTargetDir();
  if (!ziel) { alert(t('impNoTarget')); return; }
  // Die Berechtigung kann nur aus dem Klick heraus erneuert werden.
  let recht = await ziel.queryPermission({ mode: 'readwrite' });
  if (recht !== 'granted') {
    try { recht = await ziel.requestPermission({ mode: 'readwrite' }); } catch { recht = 'denied'; }
  }
  if (recht !== 'granted') { alert(t('impNoPermission')); return; }
  // Schreibrecht fuer die Quelle, damit die Originale nach "Importiert"
  // wandern koennen. Abgelehnt: kopieren ja, verschieben nein.
  try {
    darfVerschieben = (await quelle.queryPermission({ mode: 'readwrite' })) === 'granted'
      || (await quelle.requestPermission({ mode: 'readwrite' })) === 'granted';
  } catch { darfVerschieben = false; }

  laeuft = true;
  abbruch = false;
  zeige(fortEl);
  fortschritt(t('impPreparing'), 0);
  const belegt = new Set();
  for await (const [name] of ziel.entries()) belegt.add(name.toLowerCase());

  const gesamt = auswahl.reduce((s, g) => s + g.dateien.reduce((x, d) => x + d.groesse, 0), 0);
  const stand = { kopiert: 0, zuletzt: 0, modell: 0 };
  const fehler = [];
  let fertig = 0;
  const melde = (titel) => {
    const jetzt = performance.now();
    if (jetzt - stand.zuletzt < 120) return;
    stand.zuletzt = jetzt;
    fortschritt(t('impCopying', [String(stand.modell), String(auswahl.length)]),
      gesamt ? stand.kopiert / gesamt : 0,
      `${groesse(stand.kopiert)} / ${groesse(gesamt)} · ${titel}`);
  };

  for (const g of auswahl) {
    if (abbruch) break;
    stand.modell++;
    melde(g.titel);
    try {
      await importiereGruppe(g, ziel, belegt, stand, melde);
      g.fertig = true;
      g.an = false;
      fertig++;
    } catch (e) {
      if (e instanceof Abbruch) { fehler.push(t('impCancelledAt', [g.titel])); break; }
      fehler.push(`${g.titel}: ${e.message || e.name}`);
      continue;
    }
    // Erst nach fehlerfreiem Kopieren: Originale nach "Importiert". Dazu
    // die uebersprungenen Doppelten dieser Dateien - sie sind mit erledigt.
    if (darfVerschieben) {
      const mit = new Set(g.dateien);
      const liste = [...g.dateien, ...doppelte.filter((x) => mit.has(x.original) && !x.verschoben).map((x) => x.datei)];
      for (const d of liste) {
        try {
          await inErledigt(d);
          const dp = doppelte.find((x) => x.datei === d);
          if (dp) dp.verschoben = true;
        } catch (e) {
          fehler.push(t('impMoveFailed', [d.pfad, e.message || e.name]));
        }
      }
    }
  }
  laeuft = false;
  if (!vorschauLaeuft && (schlange.length || miniSchlange.length)) naechsteVorschau();

  zeige(ergEl);
  $('ergebnisTitel').textContent = t('impResultTitle', [String(fertig)]);
  const offen = gruppen.filter((g) => g.an && !g.fertig).length;
  $('ergebnisText').textContent = (offen ? t('impResultOpen', [String(offen)]) : t('impResultAll'))
    + ' ' + (darfVerschieben ? t('impResultMoved', [quelle.name + '/' + ERLEDIGT]) : t('impResultNotMoved'));
  const ul = $('ergebnisFehler');
  ul.textContent = '';
  for (const f of fehler) ul.append(el('li', null, f));
  $('zurueckZurListe').hidden = !gruppen.some((g) => !g.fertig);
}

// Eine Originaldatei nach "Importiert" verschieben, mit demselben Weg wie in
// der Quelle ("Importiert/OpenRC F1 car/files/teil.stl"). Gibt es den
// Namen dort schon, bekommt die Datei eine Nummer.
async function inErledigt(d) {
  const teile = d.pfad.split('/');
  const name = teile.pop();
  let dir = await quelle.getDirectoryHandle(ERLEDIGT, { create: true });
  for (const teil of teile) dir = await dir.getDirectoryHandle(teil, { create: true });
  const punkt = name.lastIndexOf('.');
  const stamm = punkt > 0 ? name.slice(0, punkt) : name;
  const endung = punkt > 0 ? name.slice(punkt) : '';
  let neu = name;
  for (let k = 2; await gibtEs(dir, neu); k++) neu = `${stamm} (${k})${endung}`;
  try {
    await d.handle.move(dir, neu);
    return;
  } catch (e) {
    // Verschieben nicht moeglich (etwa anderes Laufwerk): kopieren und das
    // Original entfernen.
    if (!d.eltern) throw e;
  }
  const datei = await d.handle.getFile();
  const ablage = await dir.getFileHandle(neu, { create: true });
  await datei.stream().pipeTo(await ablage.createWritable());
  await d.eltern.removeEntry(name);
}

async function gibtEs(dir, name) {
  try { await dir.getFileHandle(name); return true; } catch { return false; }
}

async function importiereGruppe(g, ziel, belegt, stand, melde) {
  // Ordnername nach dem Schema der Downloads: Titel_Quelle_Datum. Die
  // Quelle darf keinen Unterstrich enthalten, sonst zerlegt die Bibliothek
  // den Namen falsch.
  const titel = kappeName(sauberName(g.titel), ORDNER_MAX);
  const quelleTeil = sauberName(g.quelle || 'Import', 'Import').replace(/[_\s]+/g, '-');
  const datum = g.datum || heute();
  let name;
  for (let k = 1; ; k++) {
    const t2 = k === 1 ? titel : kappeName(titel, ORDNER_MAX - 6) + ` (${k})`;
    name = `${t2}_${quelleTeil}_${datum}`;
    if (!belegt.has(name.toLowerCase())) break;
  }
  belegt.add(name.toLowerCase());
  const ordner = await ziel.getDirectoryHandle(name, { create: true });

  // Ein Vorschaubild fuer jedes Modell - auch fuer die, die in der Liste nie
  // sichtbar waren.
  if (!g.vorschau && !g.vorschauFehlt) await macheVorschau(g);

  // Im Modellordner bleibt die Ordnung erhalten ("files/", "images/"). Ist
  // der gewaehlte Ordner selbst das Modell, ist sein ganzer Inhalt gemeint.
  const relativ = (d) => {
    if (!g.ordner) return g.grund === 'ordner' ? d.pfad : d.name;
    return d.pfad.startsWith(g.ordner + '/') ? d.pfad.slice(g.ordner.length + 1) : d.name;
  };
  const vergeben = new Set();
  let alteInfo = null;
  let hatPreview = false;
  const unterordner = new Map([['', ordner]]);

  for (const d of g.dateien) {
    pruefeAbbruch();
    const teile = relativ(d).split('/').map((s) => kappeName(sauberName(s, '_'), NAME_MAX));
    const dateiName = teile.pop();
    // Eine info.txt der Quelle wird in unsere eingearbeitet statt kopiert.
    if (!teile.length && dateiName.toLowerCase() === 'info.txt') {
      try { alteInfo = await (await d.handle.getFile()).text(); continue; } catch { /* dann kopieren */ }
    }
    let pfad = '';
    let dir = ordner;
    for (const teil of teile) {
      pfad = pfad ? pfad + '/' + teil : teil;
      if (!unterordner.has(pfad.toLowerCase())) {
        unterordner.set(pfad.toLowerCase(), await dir.getDirectoryHandle(teil, { create: true }));
      }
      dir = unterordner.get(pfad.toLowerCase());
    }
    // Zwei gleich benannte Dateien aus verschiedenen Ordnern duerfen sich
    // nicht ueberschreiben. Windows unterscheidet nicht nach Gross/klein.
    let endName = dateiName;
    const punkt = dateiName.lastIndexOf('.');
    const stamm = punkt > 0 ? dateiName.slice(0, punkt) : dateiName;
    const endung = punkt > 0 ? dateiName.slice(punkt) : '';
    for (let k = 2; vergeben.has((pfad + '/' + endName).toLowerCase())
      || (!pfad && endName.toLowerCase() === 'info.txt'); k++) {
      endName = `${stamm} (${k})${endung}`;
    }
    vergeben.add((pfad + '/' + endName).toLowerCase());
    if (!pfad && /^preview\.(jpe?g|png|webp|gif)$/i.test(endName)) hatPreview = true;

    const datei = await d.handle.getFile();
    const ablage = await dir.getFileHandle(endName, { create: true });
    const schreiber = await ablage.createWritable();
    await datei.stream().pipeThrough(new TransformStream({
      transform(stueck, weiter) {
        if (abbruch) throw new Abbruch('abgebrochen');
        stand.kopiert += stueck.byteLength;
        melde(g.titel);
        weiter.enqueue(stueck);
      }
    })).pipeTo(schreiber);
  }

  if (!hatPreview && g.vorschau?.blob) {
    const endung = g.vorschau.blob.type === 'image/png' ? 'png' : 'jpg';
    const ablage = await ordner.getFileHandle('preview.' + endung, { create: true });
    const w = await ablage.createWritable();
    await w.write(g.vorschau.blob);
    await w.close();
  }

  const info = await ordner.getFileHandle('info.txt', { create: true });
  const w = await info.createWritable();
  await w.write(new Blob([infoText(g, alteInfo)], { type: 'text/plain' }));
  await w.close();
}

// Derselbe Aufbau wie beim Herunterladen (background.js): Kopfzeilen
// "Schluessel: Wert", Leerzeile, danach freier Text. Die Schluessel sind
// fest deutsch, wie dort - die Datei soll in jeder Sprache gleich lesbar
// bleiben.
function infoText(g, alt) {
  const jetzt = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const zeilen = [
    '# ' + t('appName'),
    '# ' + t('infoHeader'),
    '',
    'Titel: ' + g.titel,
    'Plattform: ' + (g.quelle || ''),
    'Adresse: ' + (g.adresse || '')
  ];
  if (g.designer) zeilen.push('Designer: ' + g.designer);
  if (g.lizenz) zeilen.push('Lizenz: ' + g.lizenz);
  if (g.datum) zeilen.push('Originaldatum: ' + g.datum);
  zeilen.push('Importiert: ' + `${heute()} ${pad(jetzt.getHours())}:${pad(jetzt.getMinutes())}`
    + ' – ' + [quelle?.name, g.ordner].filter(Boolean).join('/'));
  const tags = g.tags.map((x) => x.replace(/,/g, ' ').trim()).filter(Boolean);
  if (tags.length) zeilen.push('Tags: ' + tags.join(', '));
  zeilen.push('');
  // Beschreibung (aus dem 3MF oder von Hand) im freien Teil, wie beim
  // Herunterladen die Beschreibung der Website.
  if (g.beschreibung?.trim()) zeilen.push(...g.beschreibung.trim().split(/\r?\n/), '');
  if (alt) zeilen.push(...alt.replace(/^\uFEFF/, '').split(/\r?\n/));
  zeilen.push('');
  return zeilen.join('\r\n');
}

})();
