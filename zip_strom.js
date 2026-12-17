// Grosse Zip-Archive entpacken, ohne sie in den Arbeitsspeicher zu laden.
//
// Anlass (17.12.2026): Ein Modell auf Printables kam als Zip mit 6,7 GB.
// Der normale Weg (offscreen.js mit JSZip) haelt das ganze Archiv im
// Speicher - das schafft Chrome nicht, der Download brach ab.
//
// Hier stattdessen:
//   1. Das Archiv wird Stueck fuer Stueck als Zwischendatei in den
//      Modellordner geschrieben.
//   2. Aus der Datei auf der Platte wird das Inhaltsverzeichnis am Ende des
//      Archivs gelesen (bei Archiven ueber 4 GB im Zip64-Format).
//   3. Jede Datei wird einzeln als Datenstrom entpackt (DecompressionStream,
//      "deflate-raw") und direkt geschrieben. Ein File aus dem Ordner liegt
//      auf der Platte; slice() liest nur den gebrauchten Ausschnitt.
//   4. Die Zwischendatei wird geloescht.
//
// Vorübergehend braucht das etwa den doppelten Platz auf der Platte.
// Unterstuetzt: "gespeichert" (Methode 0) und "deflate" (Methode 8) - das
// sind praktisch alle Zip-Dateien der Plattformen. Verschluesselte und
// andere Eintraege werden mit Meldung uebersprungen.

const ZIP_SIG_EOCD = 0x06054b50;
const ZIP_SIG_EOCD64 = 0x06064b50;
const ZIP_SIG_EOCD64_ORT = 0x07064b50;
const ZIP_SIG_CD = 0x02014b50;
const ZIP_SIG_LOKAL = 0x04034b50;

// Text fuers Fortschrittsband beim Laden: "5,6 / 6,7 GB · 23,4 MB/s".
// Die Geschwindigkeit wird ueber die letzten Sekunden gemittelt, sonst
// springt sie bei jedem Haeppchen. Auch von offscreen.js benutzt.
function ladeAnzeige() {
  const proben = [];
  // navigator.language statt chrome.i18n: Das gibt es im Offscreen-Dokument nicht.
  const zahl = (n, stellen) => n.toLocaleString(navigator.language,
    { minimumFractionDigits: stellen, maximumFractionDigits: stellen });
  return (geladen, gesamt) => {
    const jetzt = performance.now();
    proben.push([jetzt, geladen]);
    while (proben.length > 2 && jetzt - proben[0][0] > 3000) proben.shift();
    const [t0, b0] = proben[0];
    const tempo = jetzt - t0 > 250 ? (geladen - b0) / 1048576 / ((jetzt - t0) / 1000) : null;
    const gb = (gesamt || geladen) >= 1024 ** 3;
    const menge = (n) => gb ? zahl(n / 1024 ** 3, 1) : zahl(n / 1048576, 0);
    const teil = gesamt ? `${menge(geladen)} / ${menge(gesamt)}` : menge(geladen);
    return `${teil} ${gb ? 'GB' : 'MB'}` + (tempo === null ? '' : ` · ${zahl(tempo, 1)} MB/s`);
  };
}

async function zipLies(datei, ab, laenge) {
  return new DataView(await datei.slice(ab, ab + laenge).arrayBuffer());
}

const zahl64 = (sicht, pos) => Number(sicht.getBigUint64(pos, true));

// Inhaltsverzeichnis: [{ name, methode, verschluesselt, komprimiert,
// entpackt, kopfOrt }]
async function zipVerzeichnis(datei) {
  // Das Ende des Verzeichnisses (EOCD) steht in den letzten 22 Bytes plus
  // hoechstens 64 KB Kommentar.
  const suchLaenge = Math.min(datei.size, 22 + 65535 + 20);
  const ende = await zipLies(datei, datei.size - suchLaenge, suchLaenge);
  let eocd = -1;
  for (let i = suchLaenge - 22; i >= 0; i--) {
    if (ende.getUint32(i, true) === ZIP_SIG_EOCD) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Kein Zip-Inhaltsverzeichnis gefunden');

  let anzahl = ende.getUint16(eocd + 10, true);
  let cdGroesse = ende.getUint32(eocd + 12, true);
  let cdOrt = ende.getUint32(eocd + 16, true);

  // Zip64: Direkt vor dem EOCD steht ein Verweis auf den grossen Datensatz.
  if (eocd >= 20 && ende.getUint32(eocd - 20, true) === ZIP_SIG_EOCD64_ORT) {
    const ort64 = zahl64(ende, eocd - 20 + 8);
    const e64 = await zipLies(datei, ort64, 56);
    if (e64.getUint32(0, true) !== ZIP_SIG_EOCD64) throw new Error('Zip64-Verzeichnis beschädigt');
    anzahl = zahl64(e64, 32);
    cdGroesse = zahl64(e64, 40);
    cdOrt = zahl64(e64, 48);
  }

  const cd = await zipLies(datei, cdOrt, cdGroesse);
  const utf8 = new TextDecoder('utf-8');
  const eintraege = [];
  let pos = 0;
  for (let n = 0; n < anzahl; n++) {
    if (cd.getUint32(pos, true) !== ZIP_SIG_CD) throw new Error('Zip-Inhaltsverzeichnis beschädigt');
    const flags = cd.getUint16(pos + 8, true);
    const methode = cd.getUint16(pos + 10, true);
    let komprimiert = cd.getUint32(pos + 20, true);
    let entpackt = cd.getUint32(pos + 24, true);
    const nameLaenge = cd.getUint16(pos + 28, true);
    const extraLaenge = cd.getUint16(pos + 30, true);
    const kommentarLaenge = cd.getUint16(pos + 32, true);
    let kopfOrt = cd.getUint32(pos + 42, true);
    const name = utf8.decode(new Uint8Array(cd.buffer, cd.byteOffset + pos + 46, nameLaenge));

    // Zip64-Zusatzfeld: traegt die Werte, die oben als 0xFFFFFFFF stehen,
    // in fester Reihenfolge.
    let x = pos + 46 + nameLaenge;
    const xEnde = x + extraLaenge;
    while (x + 4 <= xEnde) {
      const id = cd.getUint16(x, true);
      const groesse = cd.getUint16(x + 2, true);
      if (id === 0x0001) {
        let p = x + 4;
        if (entpackt === 0xFFFFFFFF) { entpackt = zahl64(cd, p); p += 8; }
        if (komprimiert === 0xFFFFFFFF) { komprimiert = zahl64(cd, p); p += 8; }
        if (kopfOrt === 0xFFFFFFFF) { kopfOrt = zahl64(cd, p); p += 8; }
      }
      x += 4 + groesse;
    }

    eintraege.push({ name, methode, verschluesselt: !!(flags & 1), komprimiert, entpackt, kopfOrt });
    pos += 46 + nameLaenge + extraLaenge + kommentarLaenge;
  }
  return eintraege;
}

// Datenstrom der entpackten Datei.
async function zipEintragStrom(datei, eintrag) {
  const kopf = await zipLies(datei, eintrag.kopfOrt, 30);
  if (kopf.getUint32(0, true) !== ZIP_SIG_LOKAL) throw new Error('Zip-Eintrag beschädigt');
  const ab = eintrag.kopfOrt + 30 + kopf.getUint16(26, true) + kopf.getUint16(28, true);
  const roh = datei.slice(ab, ab + eintrag.komprimiert).stream();
  if (eintrag.methode === 0) return roh;
  if (eintrag.methode === 8) return roh.pipeThrough(new DecompressionStream('deflate-raw'));
  throw new Error('Packverfahren ' + eintrag.methode + ' wird nicht unterstützt');
}

// Ganzer Ablauf. antwort: die fetch-Antwort mit dem Archiv. ordnerFuer und
// folderName wie in offscreen.js; bereinige(pfad) macht aus einem Pfad im
// Archiv den Zielpfad (oder '' zum Ueberspringen). melde(daten) fuer das
// Fortschrittsband. Gibt die Zahl der geschriebenen Dateien zurueck.
// Abriss beim Laden: so oft wird an der erreichten Stelle neu angesetzt
// (HTTP-Range). Beobachtet 17.12.2026: Printables brach eine 6,7-GB-Datei nach
// 2,3 GB und 12 Minuten ab; der Server kann ab einem Byte weiterliefern.
const ZIP_NEUVERSUCHE = 5;

// So viele Dateien werden gleichzeitig entpackt (Messwerte unten).
const ZIP_GLEICHZEITIG = 4;

// Laedt die Antwort in writable. Reisst die Verbindung ab, wird mit
// "Range: bytes=<geladen>-" fortgesetzt. Schreibfehler gehen sofort durch -
// nur Lesefehler (Netz) werden wiederholt.
async function zipHerunterladen({ antwort, url, writable, melde, dateiname }) {
  const gesamt = Number(antwort.headers.get('content-length')) || 0;
  let geladen = 0, zuletzt = 0, versuche = 0, jetzt = antwort;
  const anzeige = ladeAnzeige();
  for (;;) {
    const leser = jetzt.body.getReader();
    let fertig = false;
    try {
      for (;;) {
        let teil;
        try {
          teil = await leser.read();
        } catch (netzfehler) {
          if (++versuche > ZIP_NEUVERSUCHE) throw netzfehler;
          console.warn(`Download abgerissen bei ${geladen} Bytes, Versuch ${versuche}:`, netzfehler);
          break;
        }
        if (teil.done) { fertig = true; break; }
        await writable.write(teil.value);
        geladen += teil.value.length;
        const uhr = Date.now();
        if (uhr - zuletzt > 300) {
          zuletzt = uhr;
          melde({
            file: dateiname, state: 'laden',
            percent: gesamt ? (geladen / gesamt) * 100 : undefined,
            text: anzeige(geladen, gesamt)
          });
        }
      }
    } finally {
      try { leser.releaseLock(); } catch { /* schon frei */ }
    }
    if (fertig) {
      if (gesamt && geladen !== gesamt) throw new Error(`Download unvollständig (${geladen} von ${gesamt} Bytes)`);
      return;
    }
    // Neu ansetzen, ab dem naechsten fehlenden Byte.
    await new Promise((r) => setTimeout(r, 2000 * versuche));
    jetzt = await fetch(url, { credentials: 'include', headers: { Range: `bytes=${geladen}-` } });
    if (jetzt.status !== 206) {
      throw new Error(`Download abgerissen, der Server kann nicht fortsetzen (HTTP ${jetzt.status})`);
    }
  }
}

async function grossesZipEntpacken({ antwort, url, ordnerFuer, folderName, bereinige, melde, dateiname }) {
  const modellOrdner = await ordnerFuer(folderName);
  // Reste frueherer Laeufe, die hart abgebrochen wurden (dann laeuft auch das
  // finally unten nicht mehr) - sie sind unbrauchbar und belegen Platz.
  const reste = [];
  for await (const [name] of modellOrdner.entries()) {
    if (/^_download_\d+\.zip\.part(\.crswap)?$/.test(name)) reste.push(name);
  }
  for (const name of reste) {
    try { await modellOrdner.removeEntry(name); } catch { /* gerade in Benutzung */ }
  }
  const zwischen = '_download_' + Date.now() + '.zip.part';
  const griff = await modellOrdner.getFileHandle(zwischen, { create: true });

  try {
    // 1. Archiv auf die Platte, mit Fortschritt und Weiterladen nach Abriss.
    const writable = await griff.createWritable();
    try {
      await zipHerunterladen({ antwort, url, writable, melde, dateiname });
      // close() dauert: Chrome liest die ganze Datei noch einmal (gemessen
      // 17.12.2026: ~200 MB/s, bei 6,7 GB also eine halbe Minute).
      melde({ file: dateiname, state: 'pruefen' });
      await writable.close();
    } catch (fehler) {
      try { await writable.abort(); } catch { /* schon zu */ }
      throw fehler;
    }

    // 2. Inhaltsverzeichnis.
    const datei = await griff.getFile();
    const eintraege = (await zipVerzeichnis(datei)).filter((e) => !e.name.endsWith('/'));
    const ziele = bereinige(eintraege.map((e) => e.name));

    // 3. Entpacken, ZIP_GLEICHZEITIG Dateien parallel. Jede Datei ist ein
    // Datenstrom und braucht kaum Speicher. Gemessen 17.12.2026 mit
    // 300-MB-STLs: 1 → 62 MB/s, 2 → 96, 4 → 124, 6 → 135 MB/s.
    let fertig = 0, erledigt = 0, naechster = 0;
    const n = eintraege.length;
    const arbeiter = async () => {
      while (naechster < n) {
        const i = naechster++;
        const eintrag = eintraege[i];
        const ziel = ziele[i];
        melde({
          file: eintrag.name.split('/').pop(), state: 'entpacken',
          percent: (erledigt / n) * 100,
          text: `${Math.min(erledigt + 1, n)} / ${n}`
        });
        try {
          if (!ziel) continue;
          if (eintrag.verschluesselt) throw new Error('verschlüsselt');
          const teile = ziel.split('/');
          const name = teile.pop();
          const ordner = await ordnerFuer([folderName, ...teile].join('/'));
          const strom = await zipEintragStrom(datei, eintrag);
          await strom.pipeTo(await (await ordner.getFileHandle(name, { create: true })).createWritable());
          fertig++;
        } catch (fehler) {
          console.error(`Datei übersprungen (${eintrag.name}):`, fehler);
        } finally {
          erledigt++;
        }
      }
    };
    await Promise.all(Array.from({ length: ZIP_GLEICHZEITIG }, arbeiter));
    return { fertig, gesamt: n };
  } finally {
    // 4. Zwischendatei weg - auch nach einem Fehler.
    try { await modellOrdner.removeEntry(zwischen); } catch { /* schon weg */ }
  }
}
