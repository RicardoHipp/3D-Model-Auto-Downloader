// Import alter Modellsammlungen: Dateien zu Modellen zusammenfassen.
//
// Reine Logik ohne Seite und ohne Chrome - so laesst sie sich auch mit Node
// gegen einen echten Ordner pruefen. Bekommt eine flache Liste der Dateien
// (Pfad relativ zum gewaehlten Ordner, Groesse, Aenderungszeit) und liefert
// Gruppen, je eine pro kuenftigem Modell. Ob das passt, entscheidet der
// Nutzer auf der Importseite; hier entsteht nur der Vorschlag.
//
// Zwei Faelle:
//
//   Ordner mit 3D-Dateien   Ein Ordner ist ein Modell. Allgemein benannte
//                           Unterordner wie "files" oder "images" (so legt
//                           Thingiverse seine Zips an) gehoeren zum Ordner
//                           darueber.
//   Lose Dateien            Liegen direkt im gewaehlten Ordner - oder sehr
//                           viele in einem Unterordner, der offensichtlich
//                           eine Sammelkiste ist. Hier entscheiden Name und
//                           Aenderungszeit:
//                             - gleicher Name (bis auf "(1)", "(repariert)")
//                             - hoechstens 60 s auseinander: zusammen
//                               heruntergeladen oder entpackt
//                             - gleiche zwei Anfangswoerter, hoechstens eine
//                               Woche auseinander
//                             - gleiches erstes Wort, am selben Tag
//                           Nur der Name allein reicht nicht: "halter_oben"
//                           von 2016 und "halter_jonas" von 2020 haben
//                           nichts miteinander zu tun.
//
// Die Aenderungszeit uebersteht Kopieren im Explorer, Entpacken und robocopy;
// die Erstellzeit nicht - die ist beim Kopieren der Tag des Kopierens.
(() => {

const MODELL_ENDUNGEN = ['.stl', '.3mf', '.step', '.stp', '.obj'];
const BILD_ENDUNGEN = ['.jpg', '.jpeg', '.png', '.webp', '.gif'];
// Was neben den Modellen mitkommt, wenn es im Modellordner liegt.
const BEGLEIT_ENDUNGEN = ['.pdf', '.txt', '.md', '.scad', '.f3d', '.fcstd', '.blend',
  '.gcode', '.bgcode', '.amf', '.ply', '.svg', '.dxf'];
// Unterordner, die keinen eigenen Namen tragen, sondern zum Modell darueber
// gehoeren.
const ALLGEMEIN = new Set(['files', 'file', 'images', 'image', 'img', 'pictures', 'photos',
  'fotos', 'bilder', 'stl', 'stls', 'stl files', 'stl_files', '3mf', 'step', 'stp', 'parts',
  'teile', 'print', 'prints', 'print files', 'cad', 'models', 'model', 'modelle', 'obj',
  'source', 'sources', 'renders', 'docs', 'documentation', 'instructions', 'anleitung']);
// Diese Ordner werden gar nicht erst durchsucht.
const UEBERSPRINGEN = new Set(['.git', 'node_modules', '_trash_', '$recycle.bin',
  'system volume information', '__macosx', '.vscode', '.idea']);
// Ab so vielen losen 3D-Dateien ist ein Unterordner eine Sammelkiste und
// wird wie der gewaehlte Ordner selbst aufgeteilt.
const SAMMEL_AB = 40;
const WURZEL_MODELL_BIS = 10;
const ZEIT_GLEICH = 60 * 1000;
const WOCHE = 7 * 24 * 3600 * 1000;
const MINDEST_WORT = 4;

const endungVon = (name) => {
  const p = name.lastIndexOf('.');
  return p > 0 ? name.slice(p).toLowerCase() : '';
};
const ohneEndung = (name) => {
  const p = name.lastIndexOf('.');
  return p > 0 ? name.slice(0, p) : name;
};
const ordnerVon = (pfad) => {
  const p = pfad.lastIndexOf('/');
  return p >= 0 ? pfad.slice(0, p) : '';
};
const letzter = (pfad) => pfad.slice(pfad.lastIndexOf('/') + 1);

function artVon(name) {
  const e = endungVon(name);
  if (MODELL_ENDUNGEN.includes(e)) return 'modell';
  if (BILD_ENDUNGEN.includes(e)) return 'bild';
  if (BEGLEIT_ENDUNGEN.includes(e)) return 'begleit';
  if (e === '.zip') return 'zip';
  return 'andere';
}

function istUeberspringen(ordnerName) {
  return UEBERSPRINGEN.has(ordnerName.toLowerCase());
}

// Kopien und Reparaturen tragen denselben Namen mit Anhang.
function bereinigt(name) {
  return ohneEndung(name)
    .replace(/(\s*\((repariert|repaired|fixed|\d+)\))+/gi, '')
    .replace(/\s*-\s*(kopie|copy)(\s*\(\d+\))?$/i, '')
    .trim();
}

function woerter(name) {
  return bereinigt(name).toLowerCase().split(/[\s_\-+.,()[\]]+/).filter(Boolean);
}

// Lesbarer Titel aus einem Dateinamen: Trenner zu Leerzeichen.
function huebsch(text) {
  return text.replace(/[_+]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function tagVon(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// --- Gruppen fuer lose Dateien -------------------------------------------

function vereinigung(n) {
  const eltern = Array.from({ length: n }, (_, i) => i);
  const finde = (i) => {
    while (eltern[i] !== i) { eltern[i] = eltern[eltern[i]]; i = eltern[i]; }
    return i;
  };
  return {
    finde,
    vereine(a, b) { const x = finde(a), y = finde(b); if (x !== y) eltern[x] = y; }
  };
}

// dateien: lose 3D-Dateien eines Ordners. Liefert Listen von Indizes samt
// Grund, warum sie zusammengefasst wurden.
// mitZeit false: nur nach dem Namen - fuer "Nach Namen aufteilen", wenn eine
// grosse Gruppe nur deshalb zusammenkam, weil alles in einem Rutsch kopiert
// wurde.
function teileLose(dateien, { mitZeit = true } = {}) {
  const n = dateien.length;
  const v = vereinigung(n);
  const gruende = Array.from({ length: n }, () => new Set());
  const merke = (a, b, grund) => {
    gruende[a].add(grund); gruende[b].add(grund);
    v.vereine(a, b);
  };
  const w = dateien.map((d) => woerter(d.name));

  // Gleicher bereinigter Name: immer zusammen.
  const nachName = new Map();
  dateien.forEach((d, i) => {
    const k = w[i].join(' ');
    if (nachName.has(k)) merke(nachName.get(k), i, 'name');
    else nachName.set(k, i);
  });

  // Gleiche Zeit: Nachbarn in der Zeitfolge.
  const zeitFolge = dateien.map((_, i) => i).sort((a, b) => dateien[a].zeit - dateien[b].zeit);
  for (let k = 1; mitZeit && k < zeitFolge.length; k++) {
    const a = zeitFolge[k - 1], b = zeitFolge[k];
    if (dateien[b].zeit - dateien[a].zeit <= ZEIT_GLEICH) merke(a, b, 'zeit');
  }

  // Gleicher Namensanfang, zeitlich nah. Innerhalb eines Eimers nach Zeit
  // sortiert und nur Nachbarn verbunden - so verkettet sich eine Serie, die
  // sich ueber Wochen hinzieht, aber jeder Schritt bleibt klein.
  const eimer = (schluessel, passt) => {
    const e = new Map();
    dateien.forEach((_, i) => {
      const k = schluessel(i);
      if (!k) return;
      if (!e.has(k)) e.set(k, []);
      e.get(k).push(i);
    });
    for (const liste of e.values()) {
      liste.sort((a, b) => dateien[a].zeit - dateien[b].zeit);
      for (let k = 1; k < liste.length; k++) {
        if (passt(dateien[liste[k - 1]], dateien[liste[k]])) merke(liste[k - 1], liste[k], 'name');
      }
    }
  };
  eimer((i) => w[i].length >= 2 && w[i].slice(0, 2).join(' '),
    (a, b) => !mitZeit || b.zeit - a.zeit <= WOCHE);
  eimer((i) => {
    const erstes = w[i][0];
    return erstes && erstes.length >= MINDEST_WORT && !/^\d+$/.test(erstes) && erstes;
  }, (a, b) => !mitZeit || tagVon(a.zeit) === tagVon(b.zeit));

  const gruppen = new Map();
  for (let i = 0; i < n; i++) {
    const r = v.finde(i);
    if (!gruppen.has(r)) gruppen.set(r, []);
    gruppen.get(r).push(i);
  }
  // Dateien mit verschiedenen Thingiverse-Nummern im Namen sind verschiedene
  // Modelle, auch wenn sie in derselben Sekunde kopiert wurden - so landen
  // etwa die Beispieldateien einer Druckerkarte. Jede Nummer bekommt ihre
  // eigene Gruppe, der Rest bleibt beisammen.
  const getrennt = [];
  for (const idx of gruppen.values()) {
    const nachNummer = new Map();
    const rest = [];
    for (const i of idx) {
      const nr = thingNummer(dateien[i].name);
      if (!nr) { rest.push(i); continue; }
      if (!nachNummer.has(nr)) nachNummer.set(nr, []);
      nachNummer.get(nr).push(i);
    }
    if (nachNummer.size <= 1 && (!nachNummer.size || !rest.length)) { getrennt.push(idx); continue; }
    if (nachNummer.size === 1 && rest.length) { getrennt.push(idx); continue; }
    for (const liste of nachNummer.values()) getrennt.push(liste);
    if (rest.length) getrennt.push(rest);
  }
  return getrennt.map((idx) => {
    const g = new Set();
    for (const i of idx) for (const x of gruende[i]) g.add(x);
    return { idx, grund: idx.length === 1 ? 'einzeln' : (g.has('name') && g.has('zeit') ? 'beides' : [...g][0] || 'name') };
  });
}

// Titel einer Gruppe: der laengste Namensanfang, den mindestens die Haelfte
// der Dateien teilt - "WC12h Desk Clock", auch wenn zwei Dateien mit
// "UNSUPPORTED_REQUEST_" beginnen. Sonst der Name der groessten Datei (die
// Liste kommt nach Groesse sortiert).
function titelFuer(namen) {
  const listen = namen.map((n) => bereinigt(n).split(/[\s_\-+]+/).filter(Boolean));
  if (listen.length === 1) return huebsch(listen[0].join(' ')) || huebsch(ohneEndung(namen[0]));
  const zaehl = new Map();
  for (const l of listen) {
    for (let k = 1; k <= Math.min(l.length, 6); k++) {
      const schl = l.slice(0, k).join(' ').toLowerCase();
      const e = zaehl.get(schl) || { n: 0, k, text: l.slice(0, k).join(' ') };
      e.n++;
      zaehl.set(schl, e);
    }
  }
  let beste = null;
  for (const e of zaehl.values()) {
    if (e.n < Math.max(2, Math.ceil(listen.length / 2))) continue;
    if (e.text.replace(/[^a-z0-9äöüß]/gi, '').length < 3) continue;
    if (!beste || e.k > beste.k || (e.k === beste.k && e.n > beste.n)) beste = e;
  }
  return huebsch(beste ? beste.text : listen[0].join(' '));
}

// Titel, die nur aus einer Kennung bestehen - "6a723c5a ae88 4be2 a638 ..."
// (so benennt MakerWorld seine Dateien), reine Zahlen, ganz kurze Namen.
// Steht im 3MF ein richtiger Titel, ist der besser.
function schlechterTitel(titel) {
  const s = String(titel || '').trim();
  const ohne = s.replace(/[\s_-]+/g, '');
  if (ohne.length < 3 || /^\d+$/.test(ohne)) return true;
  if (/^[0-9a-f]{8}[\s_-]?[0-9a-f]{4}[\s_-]?[0-9a-f]{4}/i.test(s)) return true;
  return /^[0-9a-f]{16,}$/i.test(ohne);
}

// --- Begleittexte lesen ---------------------------------------------------

// Was in README, Lizenz oder Dateinamen ueber die Herkunft steht. Thingiverse
// legt seinen Zips eine README.txt bei:
//   "OpenRC F1 car by barspin on Thingiverse: https://www.thingiverse.com/thing:1193309"
// und eine LICENSE.txt:
//   "This thing was created by Thingiverse user barspin, and is licensed under ..."
function herkunftAusText(text) {
  const raus = {};
  if (!text) return raus;
  const t = text.replace(/^\uFEFF/, '');
  const tv = t.match(/^\s*(.+?) by (.+?) on Thingiverse:\s*(https?:\/\/\S+)/m);
  if (tv) {
    raus.titel = tv[1].trim();
    raus.designer = tv[2].trim();
    raus.adresse = tv[3].trim();
    raus.quelle = 'Thingiverse';
  }
  const tvUser = t.match(/created by Thingiverse user (\S+?)[,\s]/);
  if (tvUser && !raus.designer) { raus.designer = tvUser[1]; raus.quelle = raus.quelle || 'Thingiverse'; }
  const c = t.match(/\(c\)\s*(?:\d{4}\s*)?by\s+(.+?)(?:\s+aka\s+.*)?\s*$/im);
  if (c && !raus.designer) raus.designer = c[1].trim();
  const lizenz = t.match(/licensed under (?:the |a )?(.+?)(?:\s+license)?(?:\.|$)/im);
  if (lizenz) raus.lizenz = lizenz[1].replace(/\s+/g, ' ').trim().slice(0, 120);
  const link = !raus.adresse && t.match(/https?:\/\/(?:www\.)?(printables\.com|makerworld\.com|thingiverse\.com|cults3d\.com)\/\S+/i);
  if (link) {
    raus.adresse = link[0].replace(/[)>\].,]+$/, '');
    raus.quelle = { 'printables.com': 'Printables', 'makerworld.com': 'MakerWorld',
      'thingiverse.com': 'Thingiverse', 'cults3d.com': 'Cults3D' }[link[1].toLowerCase()];
  }
  return raus;
}

// "Z Axis Knob (thing 3234).STL", "Z Axis Oiler (1 of 2, thing 4774).stl"
function thingNummer(name) {
  return name.match(/[(,]\s*thing[\s:_-]*(\d{3,})\s*\)/i)?.[1] || '';
}

function herkunftAusNamen(namen) {
  for (const n of namen) {
    const nr = thingNummer(n);
    if (nr) return { quelle: 'Thingiverse', adresse: 'https://www.thingiverse.com/thing:' + nr };
  }
  return {};
}

// "OpenRC F1 car - 1_10 RC Car - 1193309": Thingiverse haengt die Nummer an.
// "Dune+Weaver+[v1.5.1]_stls (1)": Anhaengsel vom Entpacken weg.
function ordnerTitel(name) {
  const sauber = (t) => huebsch(t.replace(/(\s*\(\d+\))+$/, '')
    .replace(/[\s_-]*(stls?|stl files|files|3mf|print files)$/i, '')) || huebsch(t);
  const m = name.match(/^(.*?)\s*-\s*(\d{5,})$/);
  return m ? { titel: sauber(m[1]), nummer: m[2] } : { titel: sauber(name), nummer: '' };
}

const istBegleitText = (name) => /^(readme|license|licence|lizenz|attribution)[^/]*\.(txt|md)$/i.test(name);

// --- Hauptteil ------------------------------------------------------------

// dateien: [{ pfad, groesse, zeit }] - pfad mit "/" relativ zum gewaehlten
// Ordner. texte: Map pfad -> Inhalt fuer Begleittexte (README, Lizenz),
// darf fehlen. wurzelName: Name des gewaehlten Ordners - Titel, falls er
// selbst ein Modell ist. lose: was mit losen Dateien im gewaehlten Ordner
// und in Sammelkisten geschieht - 'auto' (wenige: ein Modell, viele:
// aufteilen), 'zusammen' (je Ordner ein Modell) oder 'aufteilen' (immer
// nach Name und Zeit). Unterordner bleiben in jedem Fall je ein Modell.
// Gibt { gruppen, zips } zurueck.
function bildeGruppen(dateien, texte = new Map(), { wurzelName = '', lose: loseArt = 'auto' } = {}) {
  for (const d of dateien) {
    d.name = letzter(d.pfad);
    d.ordner = ordnerVon(d.pfad);
    d.art = artVon(d.name);
  }

  // Welche Ordner enthalten selbst 3D-Dateien?
  const direkt = new Map();
  for (const d of dateien) {
    if (d.art !== 'modell') continue;
    direkt.set(d.ordner, (direkt.get(d.ordner) || 0) + 1);
  }

  // Modellordner eines Ordners: allgemeine Namen hochklappen.
  const wurzelVon = (ordner) => {
    let o = ordner;
    while (o && ALLGEMEIN.has(letzter(o).toLowerCase())) o = ordnerVon(o);
    return o;
  };
  // Der gewaehlte Ordner ist normalerweise eine Sammelkiste. Hat man aber
  // einen einzelnen Modellordner gewaehlt - wenige 3D-Dateien, keine
  // weiteren Modellordner darunter -, ist er selbst das Modell. Nur bei
  // 'auto'; bei 'zusammen' fasst Schritt 2 die losen Dateien zusammen.
  const wurzelIstModell = loseArt === 'auto'
    && (direkt.get('') || 0) > 0 && direkt.get('') <= WURZEL_MODELL_BIS
    && [...direkt.keys()].every((o) => wurzelVon(o) === '');
  const istSammel = (o) => (o === '' ? !wurzelIstModell : (direkt.get(o) || 0) >= SAMMEL_AB
    && !dateien.some((d) => d.ordner === o && istBegleitText(d.name)));

  // Modellordner sammeln: zu jedem Ordner mit 3D-Dateien seine Wurzel.
  // Eine Wurzel, die selbst eine Sammelkiste ist (oder der gewaehlte Ordner),
  // nimmt die Dateien aus "files" usw. nicht als Modell auf - dann bleibt
  // der allgemeine Ordner ein eigenes Modell.
  const wurzeln = new Map();   // ordner -> wurzel
  for (const o of direkt.keys()) {
    if (istSammel(o)) continue;
    let w = wurzelVon(o);
    if (istSammel(w)) w = o;
    wurzeln.set(o, w);
  }
  // Unterordner eines Modells, das selbst 3D-Dateien hat ("Modell/INFILL
  // 100%"), sind Varianten davon und kein eigenes Modell.
  const obersteWurzel = (w) => {
    let o = ordnerVon(w), oben = w;
    while (o) {
      if (wurzeln.has(o) && wurzeln.get(o) === o) oben = o;
      o = ordnerVon(o);
    }
    return oben;
  };
  for (const [o, w] of wurzeln) wurzeln.set(o, obersteWurzel(w));

  const gruppen = [];
  let nummer = 0;
  const neueGruppe = (felder) => {
    const g = { id: 'g' + (++nummer), dateien: [], tags: [], titel: '', quelle: '', adresse: '',
      designer: '', lizenz: '', grund: 'ordner', ordner: '', ...felder };
    gruppen.push(g);
    return g;
  };

  // Tags aus dem Weg: die Ordner zwischen gewaehltem Ordner und Modell.
  const tagsAus = (pfad) => [...new Set(pfad.split('/').filter((s) => s && !ALLGEMEIN.has(s.toLowerCase()))
    .map((s) => huebsch(s).replace(/,/g, ' ').trim()).filter(Boolean))];

  // 1. Modellordner
  const nachWurzel = new Map();
  for (const w of new Set(wurzeln.values())) {
    const { titel, nummer: tvNummer } = ordnerTitel(w === '' ? wurzelName || 'Modell' : letzter(w));
    const g = neueGruppe({ titel, ordner: w, tags: tagsAus(ordnerVon(w)) });
    if (tvNummer && !g.adresse) { g.quelle = ''; g.nummerHinweis = tvNummer; }
    nachWurzel.set(w, g);
  }
  // Ordner, deren Inhalt (Bilder, Texte) zu einer Wurzel gehoert: die Wurzel
  // selbst und ihre allgemeinen Unterordner.
  const gehoertZu = (ordner) => {
    if (nachWurzel.has(ordner)) return nachWurzel.get(ordner);
    if (wurzeln.has(ordner)) return nachWurzel.get(wurzeln.get(ordner));
    // Allgemeiner Unterordner ohne eigene 3D-Dateien (etwa "images").
    let o = ordner;
    while (o && ALLGEMEIN.has(letzter(o).toLowerCase())) {
      o = ordnerVon(o);
      if (nachWurzel.has(o)) return nachWurzel.get(o);
    }
    return null;
  };

  const lose = new Map();   // Sammelordner -> lose 3D-Dateien
  const zips = [];
  for (const d of dateien) {
    if (d.art === 'zip') { zips.push(d); continue; }
    const g = gehoertZu(d.ordner);
    if (g) {
      if (d.art !== 'andere') g.dateien.push(d);
      continue;
    }
    if (d.art === 'modell' && istSammel(d.ordner)) {
      if (!lose.has(d.ordner)) lose.set(d.ordner, []);
      lose.get(d.ordner).push(d);
    }
  }

  // 2. Lose Dateien in Sammelordnern
  for (const [ordner, liste] of lose) {
    if (loseArt === 'zusammen') {
      // Alles aus diesem Ordner ein Modell, samt Bildern und Texten daneben.
      const name = ordner === '' ? wurzelName || 'Modell' : letzter(ordner);
      const g = neueGruppe({ titel: ordnerTitel(name).titel, grund: 'ordner', ordner,
        tags: tagsAus(ordnerVon(ordner)) });
      g.dateien.push(...liste.sort((a, b) => b.groesse - a.groesse));
      for (const d of dateien) {
        if (d.ordner === ordner && (d.art === 'bild' || d.art === 'begleit')) g.dateien.push(d);
      }
      continue;
    }
    // Bilder mit gleichem Namen wie ein Modell kommen mit ("teil.stl" und
    // "teil.jpg").
    const bilder = new Map();
    for (const d of dateien) {
      if (d.ordner === ordner && d.art === 'bild') bilder.set(bereinigt(d.name).toLowerCase(), d);
    }
    for (const { idx, grund } of teileLose(liste)) {
      const teile = idx.map((i) => liste[i]).sort((a, b) => b.groesse - a.groesse);
      const g = neueGruppe({
        titel: titelFuer(teile.map((d) => d.name)), grund, ordner,
        tags: tagsAus(ordner)
      });
      g.dateien.push(...teile);
      for (const d of teile) {
        const b = bilder.get(bereinigt(d.name).toLowerCase());
        if (b) { g.dateien.push(b); bilder.delete(bereinigt(d.name).toLowerCase()); }
      }
    }
  }

  // 3. Herkunft, Datum, Ordnung
  for (const g of gruppen) {
    if (g.grund === 'ordner') {
      for (const d of g.dateien) {
        if (!istBegleitText(d.name)) continue;
        const h = herkunftAusText(texte.get(d.pfad));
        for (const [k, wert] of Object.entries(h)) {
          // Den Titel aus der README nur nehmen, wenn er laenger ist als ein
          // Wort - "Model by X" waere schlechter als der Ordnername.
          if (k === 'titel' && wert.split(' ').length < 2) continue;
          if (!g[k]) g[k] = wert;
          else if (k === 'titel') g[k] = wert;
        }
      }
    }
    const ausNamen = herkunftAusNamen(g.dateien.map((d) => d.name));
    if (!g.adresse && ausNamen.adresse) Object.assign(g, ausNamen);
    if (!g.adresse && g.nummerHinweis) {
      // Nummer am Ordnernamen ohne README: vermutlich Thingiverse, aber
      // nicht sicher - nur als Vorschlag in der Adresse.
      g.adresse = 'https://www.thingiverse.com/thing:' + g.nummerHinweis;
      g.quelle = 'Thingiverse';
    }
    delete g.nummerHinweis;
    // Ein Tag, der nur den Titel wiederholt, hilft beim Suchen nicht.
    g.tags = g.tags.filter((t) => t.toLowerCase() !== g.titel.toLowerCase());
    const modelle = g.dateien.filter((d) => d.art === 'modell');
    const zeiten = (modelle.length ? modelle : g.dateien).map((d) => d.zeit).filter(Boolean);
    g.zeit = zeiten.length ? Math.min(...zeiten) : 0;
    g.datum = g.zeit ? tagVon(g.zeit) : '';
  }
  const mitModell = gruppen.filter((g) => g.dateien.some((d) => d.art === 'modell'));
  mitModell.sort((a, b) => a.zeit - b.zeit);
  return { gruppen: mitModell, zips };
}

// Fuer die Frage vor der Pruefliste: wie viele 3D-Dateien lose im
// gewaehlten Ordner liegen und wie viele Sammelkisten es darunter gibt.
function loseZaehlen(dateien) {
  const direkt = new Map();
  for (const d of dateien) {
    if (artVon(letzter(d.pfad)) !== 'modell') continue;
    const o = ordnerVon(d.pfad);
    direkt.set(o, (direkt.get(o) || 0) + 1);
  }
  let kisten = 0;
  for (const [o, n] of direkt) if (o !== '' && n >= SAMMEL_AB) kisten++;
  return { wurzel: direkt.get('') || 0, kisten };
}

const ImportGruppen = {
  loseZaehlen,
  bildeGruppen, teileLose, titelFuer, thingNummer, schlechterTitel, herkunftAusText, artVon, istUeberspringen,
  istBegleitText, bereinigt, tagVon, endungVon, MODELL_ENDUNGEN, BILD_ENDUNGEN
};
if (typeof module !== 'undefined' && module.exports) module.exports = ImportGruppen;
else globalThis.ImportGruppen = ImportGruppen;

})();
