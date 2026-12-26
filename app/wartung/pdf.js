// PDF aus einer Prüfung oder aus der ganzen Liste. Nutzt lib/jspdf und lib/autotable.

// Die PDF-Schrift kennt nur westeuropäische Zeichen. Alles andere (z. B. Emojis) wird zu "?".
const pdfText = (s) => String(s ?? '').normalize('NFC').replace(/[^\n\x20-\x7E\xA0-\xFF€„“”‚‘’–—…•]/gu, '?');
const pdfDatum = (d) => (d ? d.split('-').reverse().join('.') : '–');

const pdfName = (...teile) => `${teile.join('_')
  .replace(/[äöüÄÖÜß]/g, (z) => ({ ä: 'ae', ö: 'oe', ü: 'ue', Ä: 'Ae', Ö: 'Oe', Ü: 'Ue', ß: 'ss' })[z])
  .replace(/[^A-Za-z0-9_-]+/g, '-')}.pdf`;

const PDF_STIL = {
  theme: 'grid',
  margin: { left: 15, right: 15, top: 15, bottom: 18 },
  styles: { fontSize: 10, cellPadding: 2, textColor: 20, lineColor: 190, lineWidth: 0.2, overflow: 'linebreak' },
  headStyles: { fillColor: [200, 16, 46], textColor: 255 },
  rowPageBreak: 'avoid',
};

function pdfNeu(titel, unterzeile, quer) {
  const doc = new jspdf.jsPDF({ orientation: quer ? 'landscape' : 'portrait', format: 'a4' });
  doc.setProperties({ title: titel });
  doc.setFont('helvetica', 'bold').setFontSize(18).text(titel, 15, 20);
  doc.setFont('helvetica', 'normal').setFontSize(11).text(unterzeile, 15, 27);
  return doc;
}

// Leere Zeile für die Unterschrift und Seitenzahlen
function pdfAbschluss(doc, y) {
  const hoehe = doc.internal.pageSize.getHeight();
  const breite = doc.internal.pageSize.getWidth();
  if (y + 20 > hoehe - 12) {
    doc.addPage();
    y = 15;
  }
  doc.setDrawColor(20).setLineWidth(0.3).line(15, y + 15, 95, y + 15);
  doc.setFont('helvetica', 'normal').setFontSize(10).text('Unterschrift', 15, y + 20);
  const seiten = doc.getNumberOfPages();
  for (let i = 1; i <= seiten; i++) {
    doc.setPage(i).setFontSize(9).text(`Seite ${i} von ${seiten}`, breite - 15, hoehe - 8, { align: 'right' });
  }
  return doc;
}

function pdfPruefung(p) {
  const doc = pdfNeu('Prüfprotokoll', `Erstellt am ${pdfDatum(tag())}`);
  doc.autoTable({
    ...PDF_STIL,
    startY: 34,
    styles: { ...PDF_STIL.styles, fontSize: 11, cellPadding: 3 },
    columnStyles: { 0: { cellWidth: 50, fontStyle: 'bold', fillColor: 240 } },
    body: [
      ['Fahrzeug / Bereich', p.bereich],
      ['Art der Prüfung', p.titel],
      ['Wie oft', p.intervall],
      ['Geprüft am', pdfDatum(p.datum)],
      ['Ergebnis', p.ergebnis],
      ['Bemerkung', p.bemerkung || '–'],
      ['Nächster Termin', pdfDatum(p.naechster)],
      ['Name des Prüfers', p.pruefer],
    ].map((z) => z.map(pdfText)),
  });
  return { doc: pdfAbschluss(doc, doc.lastAutoTable.finalY), name: pdfName('Pruefung', p.bereich, p.titel, p.datum) };
}

function pdfListe(termine, pruefungen, bereich) {
  const doc = pdfNeu('Wartungsliste', pdfText(`Bereich: ${bereich} · Stand: ${pdfDatum(tag())}`), true);
  const tabelle = (titel, y, head, zeilen, columnStyles) => {
    if (y + 30 > doc.internal.pageSize.getHeight() - 18) {
      doc.addPage();
      y = 15;
    }
    doc.setFont('helvetica', 'bold').setFontSize(13).setTextColor(20).text(`${titel} (${zeilen.length})`, 15, y + 5);
    doc.autoTable({
      ...PDF_STIL,
      startY: y + 8,
      head: [head],
      body: zeilen.length ? zeilen.map((z) => z.map(pdfText)) : [[{ content: 'Keine Einträge', colSpan: head.length }]],
      columnStyles,
    });
    return doc.lastAutoTable.finalY;
  };

  let y = tabelle('Termine', 31, ['Fällig am', 'Stand', 'Fahrzeug / Bereich', 'Was', 'Wie oft'],
    termine.map((e) => [pdfDatum(e.faellig), wannText(tageBis(e.faellig)), e.bereich, e.titel, e.intervall]),
    { 0: { cellWidth: 25 }, 1: { cellWidth: 35 }, 2: { cellWidth: 40 }, 4: { cellWidth: 30 } });
  y = tabelle('Erledigte Prüfungen', y + 8,
    ['Geprüft am', 'Fahrzeug / Bereich', 'Art der Prüfung', 'Ergebnis', 'Bemerkung', 'Prüfer', 'Nächster Termin'],
    pruefungen.map((p) => [pdfDatum(p.datum), p.bereich, p.titel, p.ergebnis, p.bemerkung || '–', p.pruefer, pdfDatum(p.naechster)]),
    { 0: { cellWidth: 25 }, 1: { cellWidth: 36 }, 2: { cellWidth: 50 }, 3: { cellWidth: 25 }, 5: { cellWidth: 35 }, 6: { cellWidth: 32 } });
  return { doc: pdfAbschluss(doc, y), name: pdfName('Wartungsliste', ...(bereich === 'Alle' ? [] : [bereich]), tag()) };
}

// Android: Datei landet in den Downloads. iPhone: das Teilen-Menü öffnet sich, dort "In Dateien sichern" oder drucken.
async function pdfSpeichern({ doc, name }) {
  const datei = new File([doc.output('blob')], name, { type: 'application/pdf' });
  const iphone = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (iphone && navigator.canShare?.({ files: [datei] })) {
    try {
      await navigator.share({ files: [datei] });
    } catch (e) {
      if (e.name !== 'AbortError') throw e; // AbortError = selbst abgebrochen
    }
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(datei);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

// --- Fenster "Als PDF speichern" ---
const pdfFehler = () => alert('Das PDF konnte nicht erstellt werden. Bitte noch einmal versuchen.');
const pdfStarten = (bauen) => {
  try {
    pdfSpeichern(bauen()).catch(pdfFehler);
  } catch {
    pdfFehler();
  }
};

$('pdf').onclick = () => {
  const passt = (x) => auswahl === 'Alle' || x.bereich === auswahl;
  const termine = daten.eintraege.filter(passt).sort((a, b) => a.faellig.localeCompare(b.faellig));
  const pruefungen = daten.pruefungen.filter(passt).reverse().sort((a, b) => b.datum.localeCompare(a.datum));

  $('pdfAlles').textContent = auswahl === 'Alle' ? 'Ganze Liste' : `Ganze Liste ${auswahl}`;
  $('pdfAlles').onclick = () => pdfStarten(() => pdfListe(termine, pruefungen, auswahl));

  $('pdfEinzeln').replaceChildren(...pruefungen.map((p) => {
    const b = el('button');
    b.type = 'button';
    const was = el('div');
    was.append(el('b', p.titel), el('span', `${p.bereich} · ${p.pruefer}`));
    const wann = el('div', '', 'wann');
    wann.append(el('b', p.ergebnis), el('span', datumText(p.datum)));
    b.append(was, wann);
    b.onclick = () => pdfStarten(() => pdfPruefung(p));
    const li = el('li', '', p.ergebnis === 'Mangel' ? 'spaet' : '');
    li.append(b);
    return li;
  }));
  $('pdfLeer').hidden = pruefungen.length > 0;
  $('pdfDialog').showModal();
};
