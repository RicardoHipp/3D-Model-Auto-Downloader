// Papierkorb: ganze Modelle und einzelne Dateien verschieben, zurueckholen.
//
// Gemeinsam fuer die Uebersicht (library.js) und die Modellseite (model.js).
// Der Papierkorb ist ein Ordner "_Trash_" im Zielordner.
//
//   Ganze Modelle:     _Trash_/<Ordnername>_deleted-<Datum>/
//   Einzelne Dateien:  _Trash_/_Dateien_/<Kennung>/
//                        eintrag.json   woher (Modell, Pfad) und wann
//                        vorschau.png   das kleine Bild aus der Dateiliste
//                        datei/<Name>   die Datei selbst
//
// Die beiden werden getrennt gefuehrt: Ein Modell ist eine Karte in der
// Uebersicht, eine einzelne Datei eine Zeile darunter - jede mit eigenem
// Bild, einzeln zurueckzuholen oder zu loeschen. Zurueck geht eine Datei in
// ihr Modell, in ihren alten Unterordner; gibt es das Modell nicht mehr,
// wird es unter dem alten Namen neu angelegt.

const PAPIERKORB_ORDNER = '_Trash_';
const DATEIEN_ORDNER = '_Dateien_';
const EINTRAG = 'eintrag.json';
const VORSCHAU = 'vorschau.png';
const DATEI_FACH = 'datei';
// So viele Dateien werden beim Verschieben eines Modells gleichzeitig
// umgehaengt. Gemessen 23.11.2026, 64 Dateien: 1 = 6,7 s, 4 = 1,8 s,
// 8 = 1,0 s, 16 = 0,68 s, 32 = 0,92 s (staut sich bei Chrome). 12 liegt
// knapp unter dem Bestwert - Abstand fuer langsamere Rechner und Netzlaufwerke.
const GLEICHZEITIG = 12;

function heute() {
  const d = new Date();
  const zwei = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${zwei(d.getMonth() + 1)}-${zwei(d.getDate())}`;
}

async function gibtEs(ordner, name) {
  try { await ordner.getDirectoryHandle(name); return true; } catch { return false; }
}

async function freierName(ordner, wunsch) {
  let name = wunsch;
  for (let n = 2; await gibtEs(ordner, name); n++) name = `${wunsch}-${n}`;
  return name;
}

// Freier Dateiname: "Name.stl", sonst "Name (2).stl" ...
async function freieDatei(ordner, wunsch) {
  const punkt = wunsch.lastIndexOf('.');
  const basis = punkt > 0 ? wunsch.slice(0, punkt) : wunsch;
  const endung = punkt > 0 ? wunsch.slice(punkt) : '';
  for (let n = 1; ; n++) {
    const name = n === 1 ? wunsch : `${basis} (${n})${endung}`;
    try { await ordner.getFileHandle(name); } catch { return name; }
  }
}

async function schreibeInhalt(ordner, name, inhalt) {
  const strom = await (await ordner.getFileHandle(name, { create: true })).createWritable();
  await strom.write(inhalt);
  await strom.close();
}

// Zu lange Pfade: Windows laesst Chrome hoechstens 260 Zeichen. Der
// Papierkorb verlaengert jeden Pfad ("_Trash_\", "_deleted-<Datum>").
// Beobachtet 17.12.2026: Eine PDF von Printables mit 124 Zeichen Namen lag
// mit 240 Zeichen im Modell, im Papierkorb waeren es 267 geworden - Chrome
// meldet das als NotFoundError, und das Verschieben blieb bei 32 / 33 stehen.
// Wie lang der Pfad bis zum Zielordner ist, verraet Chrome nicht. Deshalb:
// erst der volle Name, und wenn der scheitert, schrittweise kuerzere.
const KURZ_STUFEN = [60, 30, 12];

// "Anfang~k3f9.pdf": Das Kennzeichen kommt aus dem vollen Namen. Zwei lange
// Namen mit gleichem Anfang (Teil A / Teil B) wuerden sonst gekuerzt gleich
// heissen - und bei mehreren gleichzeitigen Vorgaengen einander ueberschreiben.
function kuerzereNamen(name) {
  const punkt = name.lastIndexOf('.');
  const endung = punkt > 0 && name.length - punkt <= 10 ? name.slice(punkt) : '';
  const basis = name.slice(0, name.length - endung.length);
  let h = 0;
  for (const c of name) h = (Math.imul(h, 31) + c.codePointAt(0)) >>> 0;
  const kennung = h.toString(36).slice(0, 5);
  return KURZ_STUFEN.filter((n) => basis.length > n)
    .map((n) => basis.slice(0, n).trimEnd() + '~' + kennung + endung);
}

// Ordner anlegen, notfalls unter gekuerztem Namen.
async function ordnerAnlegen(eltern, name) {
  let fehler;
  for (const versuch of [name, ...kuerzereNamen(name)]) {
    try { return await eltern.getDirectoryHandle(versuch, { create: true }); } catch (f) { fehler = f; }
  }
  throw fehler;
}

// Eine Datei nach nachOrdner bringen: umhaengen, sonst kopieren - und wenn
// beides am Namen scheitert, unter gekuerztem Namen. Die Quelle bleibt beim
// Kopieren liegen (der Aufrufer raeumt sie weg). Gibt den Namen zurueck,
// unter dem die Datei jetzt liegt.
async function legeAb(handle, nachOrdner, wunsch) {
  const kannUmhaengen = typeof FileSystemFileHandle.prototype.move === 'function';
  let fehler;
  for (const name of [wunsch, ...kuerzereNamen(wunsch)]) {
    if (kannUmhaengen) {
      try { await handle.move(nachOrdner, name); return name; } catch { /* dann kopieren */ }
    }
    try {
      const strom = await (await nachOrdner.getFileHandle(name, { create: true })).createWritable();
      await (await handle.getFile()).stream().pipeTo(strom);
      return name;
    } catch (f) { fehler = f; }
  }
  throw fehler;
}

// Eine Datei umhaengen; wo move() nicht geht, kopieren und loeschen. Gibt
// den Namen zurueck, unter dem sie jetzt liegt (gekuerzt, wenn noetig).
async function verschiebeDatei(handle, vonOrdner, name, nachOrdner, neuerName) {
  const genommen = await legeAb(handle, nachOrdner, neuerName);
  // Nach einem Umhaengen ist die Quelle schon weg, nach Kopieren nicht.
  try {
    await vonOrdner.removeEntry(name);
  } catch (f) {
    if (f?.name !== 'NotFoundError') throw f;
  }
  return genommen;
}

// Ordner lassen sich nicht verschieben (gemessen 23.11.2026: move() auf einem
// Ordner wirft TypeError), einzelne Dateien schon - und das ist ein echtes
// Umhaengen, 100 MB in gut 60 ms. Jede Datei wird in den neuen Ordner
// umgehaengt, und wo das nicht geht, kopiert. Danach ist der alte Ordner
// leer und wird entfernt.
//
// Erst wird alles aufgelistet, dann verschoben: Dateien aus einem Ordner zu
// nehmen, waehrend man ihn noch durchlaeuft, kann Eintraege ueberspringen -
// und die verschwaenden dann mit dem alten Ordner. Die Liste liefert
// nebenbei die Gesamtzahl fuer die Anzeige; nur auflisten, nichts lesen,
// kostet kaum Zeit.
//
// melde(erledigt, gesamt): optional, nach jeder Datei.
async function verschiebe(vonEltern, name, nachEltern, neuerName, melde = null) {
  const quelle = await vonEltern.getDirectoryHandle(name);
  const ziel = await nachEltern.getDirectoryHandle(neuerName, { create: true });
  const liste = [];
  const sammle = async (von, nach) => {
    for await (const [kind, eintrag] of von.entries()) {
      if (eintrag.kind === 'directory') {
        await sammle(eintrag, await ordnerAnlegen(nach, kind));
      } else {
        liste.push([kind, eintrag, nach]);
      }
    }
  };
  await sammle(quelle, ziel);

  // Mehrere Dateien gleichzeitig: Ein einzelnes Umhaengen wartet vor allem
  // auf Chrome selbst (Messwerte bei GLEICHZEITIG). Scheitert das Umhaengen
  // einer Datei, wird nur diese kopiert - die naechste versucht es wieder
  // mit Umhaengen.
  // Zu lange Namen kuerzt legeAb (siehe dort).
  let naechste = 0, erledigt = 0;
  melde?.(0, liste.length);
  const arbeiter = async () => {
    while (naechste < liste.length) {
      const [kind, eintrag, nach] = liste[naechste++];
      await legeAb(eintrag, nach, kind);
      melde?.(++erledigt, liste.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(GLEICHZEITIG, liste.length) }, arbeiter));
  await vonEltern.removeEntry(name, { recursive: true });
}

// --- Ganze Modelle ------------------------------------------------------------

async function modellInPapierkorb(wurzel, name) {
  const korb = await wurzel.getDirectoryHandle(PAPIERKORB_ORDNER, { create: true });
  await verschiebe(wurzel, name, korb, await freierName(korb, `${name}_deleted-${heute()}`));
}

// Unter dem alten Namen zurueck, ohne Loeschmarke (geloescht: deren Muster).
// Ist der Name vergeben, haengt freierName eine Nummer an.
async function modellAusPapierkorb(wurzel, name, geloescht, melde = null) {
  const korb = await wurzel.getDirectoryHandle(PAPIERKORB_ORDNER);
  const ziel = await freierName(wurzel, name.replace(geloescht, ''));
  await verschiebe(korb, name, wurzel, ziel, melde);
  return ziel;
}

// --- Einzelne Dateien -----------------------------------------------------------

// modell: Ordnername des Modells; pfad: relativ dazu, mit "/"; handle und
// eltern: die Datei und der Ordner, in dem sie liegt; vorschau: Blob oder null.
async function dateiInPapierkorb(wurzel, modell, pfad, handle, eltern, vorschau) {
  const korb = await wurzel.getDirectoryHandle(PAPIERKORB_ORDNER, { create: true });
  const ablage = await korb.getDirectoryHandle(DATEIEN_ORDNER, { create: true });
  const kennung = await freierName(ablage, Date.now().toString(36));
  const ordner = await ablage.getDirectoryHandle(kennung, { create: true });
  const name = pfad.split('/').pop();
  let abgelegt = name;
  try {
    await schreibeInhalt(ordner, EINTRAG, JSON.stringify({ modell, pfad, geloescht: new Date().toISOString() }));
    if (vorschau) await schreibeInhalt(ordner, VORSCHAU, vorschau);
    const fach = await ordner.getDirectoryHandle(DATEI_FACH, { create: true });
    abgelegt = await verschiebeDatei(handle, eltern, name, fach, name);
  } catch (fehler) {
    // Halb angelegt nicht liegen lassen - die Datei ist dann noch am alten Ort.
    try { await ablage.removeEntry(kennung, { recursive: true }); } catch { /* egal */ }
    throw fehler;
  }
  // Gekuerzt abgelegt (zu langer Pfad): den Ablagenamen vermerken, damit sie
  // beim Zurueckholen ihren alten Namen wiederbekommt. Bewusst ausserhalb des
  // Aufraeumens oben - die Datei liegt jetzt hier und darf nicht mit weg.
  if (abgelegt !== name) {
    await schreibeInhalt(ordner, EINTRAG, JSON.stringify({ modell, pfad, ablage: abgelegt, geloescht: new Date().toISOString() }));
  }
}

// Alle einzeln geloeschten Dateien, neueste zuerst:
// [{ kennung, modell, pfad, name, geloescht, groesse, vorschau: Blob|null }]
async function geloeschteDateien(wurzel) {
  let ablage;
  try {
    ablage = await (await wurzel.getDirectoryHandle(PAPIERKORB_ORDNER)).getDirectoryHandle(DATEIEN_ORDNER);
  } catch {
    return [];
  }
  const raus = [];
  for await (const [kennung, ordner] of ablage.entries()) {
    if (ordner.kind !== 'directory') continue;
    try {
      const angaben = JSON.parse(await (await (await ordner.getFileHandle(EINTRAG)).getFile()).text());
      const name = angaben.pfad.split('/').pop();
      const datei = await (await (await ordner.getDirectoryHandle(DATEI_FACH)).getFileHandle(angaben.ablage || name)).getFile();
      let vorschau = null;
      try { vorschau = await (await ordner.getFileHandle(VORSCHAU)).getFile(); } catch { /* keine */ }
      raus.push({ kennung, ...angaben, name, groesse: datei.size, vorschau });
    } catch { /* unvollstaendiger Eintrag - auslassen */ }
  }
  return raus.sort((a, b) => b.geloescht.localeCompare(a.geloescht));
}

// Zurueck ins Modell, in den alten Unterordner. Ist der Name dort vergeben,
// mit Nummer. Gibt den Pfad zurueck, unter dem die Datei jetzt liegt.
async function dateiAusPapierkorb(wurzel, kennung) {
  const ablage = await (await wurzel.getDirectoryHandle(PAPIERKORB_ORDNER)).getDirectoryHandle(DATEIEN_ORDNER);
  const ordner = await ablage.getDirectoryHandle(kennung);
  const { modell, pfad, ablage: abgelegt } = JSON.parse(await (await (await ordner.getFileHandle(EINTRAG)).getFile()).text());
  const teile = pfad.split('/');
  const name = teile.pop();
  let ziel = await wurzel.getDirectoryHandle(modell, { create: true });
  for (const t of teile) ziel = await ziel.getDirectoryHandle(t, { create: true });
  const fach = await ordner.getDirectoryHandle(DATEI_FACH);
  const imFach = abgelegt || name;
  const neuerName = await verschiebeDatei(await fach.getFileHandle(imFach), fach, imFach, ziel, await freieDatei(ziel, name));
  await ablage.removeEntry(kennung, { recursive: true });
  return [...teile, neuerName].join('/');
}

async function dateiEndgueltigLoeschen(wurzel, kennung) {
  const ablage = await (await wurzel.getDirectoryHandle(PAPIERKORB_ORDNER)).getDirectoryHandle(DATEIEN_ORDNER);
  await ablage.removeEntry(kennung, { recursive: true });
}
