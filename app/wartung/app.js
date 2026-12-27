// Anzeige und Bedienung. Laden und Speichern steht in speicher.js.

const $ = (id) => document.getElementById(id);

const alsText = (d) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((x) => String(x).padStart(2, '0')).join('-');

// Heutiges Datum plus n Tage (Ortszeit)
function tag(n = 0) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return alsText(d);
}

// Nächster Termin nach dem Intervall. Aus dem 31. wird in kurzen Monaten der letzte Tag.
function plusIntervall(datum, intervall) {
  const [j, m, t] = datum.split('-').map(Number);
  if (intervall === 'wöchentlich') return alsText(new Date(j, m - 1, t + 7));
  const monate = { monatlich: 1, 'alle 3 Monate': 3, halbjährlich: 6, jährlich: 12 }[intervall];
  if (!monate) return '';
  const letzter = new Date(j, m + monate, 0).getDate();
  return alsText(new Date(j, m - 1 + monate, Math.min(t, letzter)));
}

const daten = { eintraege: [], pruefungen: [] };
let auswahl = 'Alle';

// Tage von heute bis zum Datum, negativ = überfällig
const tageBis = (datum) => Math.round((Date.parse(datum) - Date.parse(tag())) / 86400000);

function wannText(n) {
  if (n < -1) return `${-n} Tage zu spät`;
  if (n === -1) return '1 Tag zu spät';
  if (n === 0) return 'heute';
  if (n === 1) return 'morgen';
  return `in ${n} Tagen`;
}

const datumText = (datum) => new Date(`${datum}T12:00`).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });

function el(name, text, klasse) {
  const e = document.createElement(name);
  if (text) e.textContent = text;
  if (klasse) e.className = klasse;
  return e;
}

function zeile(e) {
  const n = tageBis(e.faellig);
  const li = el('li', '', n < 0 ? 'spaet' : n <= e.tageVorher ? 'bald' : '');
  const was = el('div');
  was.append(el('b', e.titel), el('span', `${e.bereich} · ${e.intervall}`));
  const wann = el('div', '', 'wann');
  wann.append(el('b', wannText(n)), el('span', datumText(e.faellig)));
  const b = el('button');
  b.type = 'button';
  b.append(was, wann);
  b.onclick = () => fertigOeffnen(e);
  li.append(b);
  return li;
}

function abschnitt(titel, liste, klasse) {
  if (!liste.length) return [];
  const ul = el('ul');
  ul.append(...liste.map(zeile));
  return [el('h2', `${titel} (${liste.length})`, klasse), ul];
}

function zeigen() {
  $('heute').textContent = datumText(tag());
  $('filter').replaceChildren(...['Alle', ...CFG.bereiche].map((name) => {
    const b = el('button', name);
    b.type = 'button';
    b.setAttribute('aria-pressed', name === auswahl);
    b.onclick = () => {
      auswahl = name;
      zeigen();
      [...$('filter').children].find((x) => x.textContent === name).focus();
    };
    return b;
  }));

  const liste = daten.eintraege
    .filter((e) => auswahl === 'Alle' || e.bereich === auswahl)
    .sort((a, b) => a.faellig.localeCompare(b.faellig));
  const spaet = liste.filter((e) => tageBis(e.faellig) < 0);
  const naechste = liste.filter((e) => tageBis(e.faellig) >= 0);

  $('liste').replaceChildren(
    ...abschnitt('Überfällig', spaet, 'spaet'),
    ...abschnitt('Nächste Termine', naechste),
    ...(liste.length ? [] : [el('p', 'Keine Termine eingetragen.', 'leer')]),
  );
}

// --- Laden ---
// Es ist immer nur eins zu sehen: ein Hinweis oder die Liste.
function ansicht(name, text = '') {
  $('hinweis').hidden = name !== 'hinweis';
  $('hinweisText').textContent = text;
  $('nochmal').hidden = false;
  $('inhalt').hidden = $('unten').hidden = name !== 'liste';
}

const KEIN_ZUGANG = 'Kein Zugang. Dieser Bereich ist nur für den Gerätewart. Bitte zuerst im Mängelmelder als Gerätewart anmelden.';

// leise = Liste stehen lassen, wenn gerade keine Verbindung da ist
async function laden(leise = false) {
  try {
    Object.assign(daten, await speicher.laden());
    ansicht('liste');
    zeigen();
  } catch (e) {
    if (e instanceof Abgemeldet) ansicht('hinweis', KEIN_ZUGANG);
    else if (!leise) ansicht('hinweis', e.message);
  }
}

// Speichern oder löschen: Knopf sperren, damit nichts doppelt passiert, und Fehler im Formular zeigen
async function ausfuehren(form, knopf, tun) {
  if (knopf.disabled) return;
  const fehler = form.querySelector('.fehler');
  knopf.disabled = true;
  fehler.textContent = '';
  try {
    await tun();
  } catch (e) {
    if (e instanceof Abgemeldet) {
      form.closest('dialog')?.close();
      ansicht('hinweis', KEIN_ZUGANG);
    } else fehler.textContent = e.message;
  } finally {
    knopf.disabled = false;
  }
}

function beimAbschicken(form, tun) {
  form.onreset = () => { form.querySelector('.fehler').textContent = ''; };
  form.onsubmit = (ev) => {
    ev.preventDefault();
    ausfuehren(form, form.querySelector('[type=submit]'), tun);
  };
}

$('nochmal').onclick = () => laden();

// --- Neuer Termin ---
const neuForm = $('neuForm');
const tageVorschlag = () => {
  neuForm.tageVorher.value = neuForm.intervall.value === 'wöchentlich' ? 1 : 7;
};

$('neuBereiche').append(...CFG.bereiche.map((name) => {
  const label = el('label');
  const radio = el('input');
  Object.assign(radio, { type: 'radio', name: 'bereich', value: name, required: true });
  label.append(radio, name);
  return label;
}));
$('neuIntervall').append(...CFG.intervalle.map((name) => el('option', name)));
$('neuIntervall').onchange = tageVorschlag;

$('neu').onclick = () => {
  neuForm.reset();
  neuForm.intervall.value = 'monatlich';
  tageVorschlag();
  if (auswahl !== 'Alle') neuForm.bereich.value = auswahl;
  $('neuDialog').showModal();
};

beimAbschicken(neuForm, async () => {
  const titel = neuForm.titel.value.trim();
  if (!titel) {
    neuForm.titel.value = '';
    neuForm.reportValidity();
    return;
  }
  const bereich = neuForm.bereich.value;
  await speicher.eintragen({
    bereich,
    titel,
    intervall: neuForm.intervall.value,
    tageVorher: Number(neuForm.tageVorher.value),
    faellig: neuForm.faellig.value,
  });
  if (auswahl !== bereich) auswahl = 'Alle';
  $('neuDialog').close();
  await laden();
});

// --- Abhaken ---
const fertigForm = $('fertigForm');
let offen = null; // der Eintrag, der gerade abgehakt wird

const naechsterVorschlag = () => {
  if (!fertigForm.datum.value) return;
  fertigForm.naechster.value = plusIntervall(fertigForm.datum.value, offen.intervall);
  const [j, m, t] = fertigForm.datum.value.split('-').map(Number);
  fertigForm.naechster.min = alsText(new Date(j, m - 1, t + 1));
};

function fertigOeffnen(e) {
  offen = e;
  const einmalig = e.intervall === 'einmalig';
  fertigForm.reset();
  $('fertigTitel').textContent = e.titel;
  $('fertigInfo').textContent = `${e.bereich} · ${e.intervall} · fällig ${datumText(e.faellig)}`;
  fertigForm.datum.max = tag();
  fertigForm.datum.value = tag();
  fertigForm.pruefer.value = daten.pruefungen.at(-1)?.pruefer || '';
  $('naechsterFeld').hidden = einmalig;
  fertigForm.naechster.required = !einmalig;
  naechsterVorschlag();
  $('fertigDialog').showModal();
}
fertigForm.datum.onchange = naechsterVorschlag;

beimAbschicken(fertigForm, async () => {
  await speicher.abhaken(offen, {
    datum: fertigForm.datum.value,
    ergebnis: fertigForm.ergebnis.value,
    bemerkung: fertigForm.bemerkung.value.trim(),
    pruefer: fertigForm.pruefer.value.trim(),
    naechster: fertigForm.naechster.value,
  });
  $('fertigDialog').close();
  await laden();
});

// --- Löschen ---
$('loeschen').onclick = () => {
  if (!confirm(`„${offen.titel}“ löschen?\n\nDer Termin ist dann weg. Schon erledigte Prüfungen bleiben erhalten.`)) return;
  ausfuehren(fertigForm, $('loeschen'), async () => {
    await speicher.loeschen(offen);
    $('fertigDialog').close();
    await laden();
  });
};

document.querySelectorAll('.zurueck').forEach((b) => {
  b.onclick = () => b.closest('dialog').close();
});

// Kommt die App wieder nach vorn, neu laden. Sonst stimmen am nächsten Tag die Tage nicht mehr.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || $('inhalt').hidden || document.querySelector('dialog[open]')) return;
  zeigen();
  laden(true);
});

$('heute').textContent = datumText(tag());
$('demo').hidden = speicher !== testbetrieb;
laden();
