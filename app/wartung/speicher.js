// Laden und Speichern. Ist in config.js eine Datenbank eingetragen, wird sie benutzt.
// Sonst läuft der Testbetrieb: Beispieldaten, nur auf diesem Gerät.
//
// Eintrag: { id, bereich, titel, intervall, tageVorher, faellig }
// Prüfung: { bereich, titel, intervall, datum, ergebnis, bemerkung, pruefer, naechster }
// Jedes Datum ist Text 'JJJJ-MM-TT', tageVorher = so früh wird erinnert.

// ---------- Testbetrieb ----------
const TEST = 'wartungsplaner-test';

function beispiele() {
  return [
    ['HLF 10', 'Fahrzeug-Check', 'wöchentlich', 1, -3],
    ['MZF', 'Licht und Reifendruck', 'monatlich', 3, -1],
    ['Fahrzeughalle', 'Notbeleuchtung testen', 'monatlich', 3, 0],
    ['HLF 10', 'Pumpe Probelauf', 'monatlich', 3, 2],
    ['Werkstatt', 'Ladegeräte prüfen', 'wöchentlich', 1, 4],
    ['HLF 10', 'Stromerzeuger Probelauf', 'monatlich', 7, 6],
    ['Fahrzeughalle', 'Rolltore prüfen', 'jährlich', 14, 11],
    ['MZF', 'TÜV-Termin', 'einmalig', 14, 18],
    ['HLF 10', 'Steckleiter prüfen', 'jährlich', 14, 24],
    ['MZF', 'Verbandkasten prüfen', 'halbjährlich', 7, 40],
  ].map(([bereich, titel, intervall, tageVorher, n], i) => ({ id: String(i + 1), bereich, titel, intervall, tageVorher, faellig: tag(n) }));
}

const testbetrieb = {
  stand: null,
  async laden() {
    if (!this.stand) {
      try {
        this.stand = JSON.parse(localStorage.getItem(TEST));
      } catch { /* nichts Lesbares gespeichert */ }
      this.stand ||= { eintraege: beispiele(), pruefungen: [] };
    }
    return { eintraege: [...this.stand.eintraege], pruefungen: [...this.stand.pruefungen] };
  },
  sichern() {
    localStorage.setItem(TEST, JSON.stringify(this.stand));
  },
  async eintragen(e) {
    this.stand.eintraege.push({ id: String(Date.now()), ...e });
    this.sichern();
  },
  async abhaken(e, p) {
    this.stand.pruefungen.push({ bereich: e.bereich, titel: e.titel, intervall: e.intervall, ...p });
    this.stand.eintraege = e.intervall === 'einmalig'
      ? this.stand.eintraege.filter((x) => x.id !== e.id)
      : this.stand.eintraege.map((x) => (x.id === e.id ? { ...x, faellig: p.naechster } : x));
    this.sichern();
  },
  async loeschen(e) {
    this.stand.eintraege = this.stand.eintraege.filter((x) => x.id !== e.id);
    this.sichern();
  },
};

// ---------- Datenbank (Supabase, siehe supabase/schema.sql) ----------
// Anmeldungen vom Mängelmelder: Name und Gerätewart. Gleiche Adresse, darum hier lesbar.
const TOKEN = 'ffh-member-token';
const GW_TOKEN = 'ffh-gw-token';
const SEITE = 1000; // so viele Zeilen liefert Supabase höchstens auf einmal

class Abgemeldet extends Error {}

const datenbank = {
  token: null,
  gwToken: null,

  async anfrage(pfad, body) {
    let antwort;
    let text;
    try {
      antwort = await fetch(`${CFG.supabaseUrl}/rest/v1/${pfad}`, {
        method: body ? 'POST' : 'GET',
        headers: { apikey: CFG.supabaseKey, 'Content-Type': 'application/json', ...(this.token && { 'x-member-token': this.token, 'x-gw-token': this.gwToken }) },
        body: body && JSON.stringify(body),
        cache: 'no-store',
        signal: AbortSignal.timeout(15000),
      });
      text = await antwort.text();
    } catch {
      throw new Error('Keine Verbindung. Bitte Internet prüfen und noch einmal versuchen.');
    }
    let inhalt = null;
    try {
      inhalt = text ? JSON.parse(text) : null;
    } catch { /* keine JSON-Antwort, zum Beispiel eine Fehlerseite */ }
    if (antwort.ok) return inhalt;
    if (inhalt?.code === '42501' || inhalt?.message === 'Nicht angemeldet') throw new Abgemeldet();
    // P0001 = eigene Meldung aus schema.sql, die ist für den Benutzer gedacht
    throw new Error(inhalt?.code === 'P0001' ? inhalt.message : 'Das hat nicht geklappt. Bitte später noch einmal versuchen.');
  },

  async alle(tabelle) {
    const zeilen = [];
    for (;;) {
      const teil = await this.anfrage(`${tabelle}?select=*&order=created_at.asc,id.asc&limit=${SEITE}&offset=${zeilen.length}`);
      zeilen.push(...teil);
      if (teil.length < SEITE) return zeilen;
    }
  },

  async laden() {
    try {
      this.token = localStorage.getItem(TOKEN);
      this.gwToken = localStorage.getItem(GW_TOKEN);
    } catch { /* kein Speicher, also kein Zugang */ }
    if (!this.token || !this.gwToken) throw new Abgemeldet();
    // Ohne Zugang liefert die Datenbank leere Listen statt eines Fehlers. Darum erst fragen.
    if (!(await this.anfrage('rpc/angemeldet', {}))) throw new Abgemeldet();
    const [eintraege, pruefungen] = await Promise.all([this.alle('eintraege'), this.alle('pruefungen')]);
    return { eintraege: eintraege.map(({ tage_vorher: tageVorher, ...e }) => ({ ...e, tageVorher })), pruefungen };
  },

  async eintragen({ tageVorher, ...e }) {
    await this.anfrage('eintraege', { ...e, tage_vorher: tageVorher });
  },

  async abhaken(e, p) {
    await this.anfrage('rpc/abhaken', {
      p_eintrag: e.id,
      p_datum: p.datum,
      p_ergebnis: p.ergebnis,
      p_bemerkung: p.bemerkung,
      p_pruefer: p.pruefer,
      p_naechster: p.naechster || null,
    });
  },

  async loeschen(e) {
    await this.anfrage('rpc/termin_loeschen', { p_eintrag: e.id });
  },
};

const speicher = CFG.supabaseUrl ? datenbank : testbetrieb;
