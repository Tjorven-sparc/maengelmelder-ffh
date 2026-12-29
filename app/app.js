import { CFG } from './config.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const GW_KEY = 'ffh-gw-token';
const NAME_KEY = 'ffh-name';
const MEMBER_KEY = 'ffh-member-token';
const WEHR_KEY = 'ffh-wehr';
const KONTEN_KEY = 'ffh-konten';
const PUSH_KEY = 'ffh-push'; // Code der Wehr, für die Push auf diesem Gerät zuletzt eingeschaltet wurde
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* egal */ } },
};

/* ---------- Datenzugriff: Supabase oder Demo ---------- */

async function supabaseApi() {
  const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm');
  // Datenbank und Fotos prüfen bei jeder Anfrage, ob dieses Gerät registriert ist.
  const memberFetch = (input, init = {}) => {
    const headers = new Headers(init.headers);
    if (member && /\/(rest|storage)\/v1\//.test(String(input))) headers.set('x-member-token', member);
    if (token && /\/rpc\/wartung_button|\/object\/wappen\/|\/object\/fotos$/.test(String(input))) headers.set('x-gw-token', token);
    return fetch(input, { ...init, headers });
  };
  const sb = createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, { auth: { persistSession: false }, global: { fetch: memberFetch } });
  const fail = (error) => { if (error) throw new Error(error.message || 'Fehler beim Server'); };
  return {
    demo: false,
    async register(code, name) { const { data, error } = await sb.rpc('member_register', { p_code: code, p_name: name }); fail(error); return data; },
    async memberInfo() { const { data, error } = await sb.rpc('member_info'); fail(error); return data; },
    async wehrInfo(code) { const { data, error } = await sb.rpc('wehr_info', { p_code: code }); fail(error); return data; },
    // bilder = { 'Dateiname': Blob } für ein neues Wappen, sonst null
    async wehrSave(token, name, kurz, bereiche, bilder) {
      let ordner = null;
      if (bilder) {
        ordner = `${wehr.code}/${crypto.randomUUID()}`;
        await Promise.all(Object.entries(bilder).map(async ([datei, blob]) => {
          const { error } = await sb.storage.from('wappen').upload(`${ordner}/${datei}`, blob, { contentType: 'image/png', upsert: false });
          fail(error);
        }));
      }
      const { data, error } = await sb.rpc('gw_wehr_save', { p_token: token, p_kurz: kurz, p_bereiche: bereiche, p_wappen: ordner, p_name: name });
      fail(error);
      return data;
    },
    async wartung() { const { data, error } = await sb.rpc('wartung_button'); fail(error); return !!data; },
    async list() {
      const cutoff = new Date(Date.now() - CFG.erledigtAusblendenNachTagen * 864e5).toISOString();
      const { data, error } = await sb.from('reports').select('*')
        .or(`status.neq.Erledigt,done_at.gt.${cutoff}`)
        .order('created_at', { ascending: false }).limit(500);
      fail(error);
      return data.map((r) => ({ ...r, photo_url: r.photo_path ? sb.storage.from('fotos').getPublicUrl(r.photo_path).data.publicUrl : null }));
    },
    async gibtEs(id) { const { data, error } = await sb.from('reports').select('id').eq('id', id).maybeSingle(); fail(error); return !!data; },
    // Meldung und Foto haben dieselbe feste Nummer. Gibt es sie schon, kam ein früherer Versuch doch an.
    async create(id, r, photo) {
      let photo_path = null;
      if (photo) {
        if (!wehr) throw new Error('Internet prüfen');
        photo_path = `${wehr.code}/${id}.jpg`; // jede Wehr hat ihren eigenen Ordner
        const { error } = await sb.storage.from('fotos').upload(photo_path, photo, { contentType: 'image/jpeg', upsert: false });
        if (!/already exists/i.test(error?.message)) fail(error); // schon beim früheren Versuch hochgeladen
      }
      const { error } = await sb.from('reports').insert({ ...r, id, photo_path });
      if (error?.code !== '23505') fail(error);
      sb.functions.invoke('notify', { body: { id } }).catch(() => {});
    },
    async login(pin) { const { data, error } = await sb.rpc('gw_login', { p_pin: pin }); fail(error); return data; },
    async check(token) { const { data, error } = await sb.rpc('gw_check', { p_token: token }); fail(error); return !!data; },
    async update(token, id, status, note) { const { error } = await sb.rpc('gw_update', { p_token: token, p_id: id, p_status: status, p_note: note }); fail(error); },
    async remove(token, id) {
      // Erst das Foto, dann die Meldung: Ohne die Meldung lässt der Speicher das Foto nicht mehr löschen.
      const { data: r, error: e1 } = await sb.from('reports').select('photo_path').eq('id', id).maybeSingle(); fail(e1);
      if (r?.photo_path) { const { error } = await sb.storage.from('fotos').remove([r.photo_path]); fail(error); }
      const { error } = await sb.rpc('gw_delete', { p_token: token, p_id: id }); fail(error);
    },
    async pushSubscribe(token, sub) { const { error } = await sb.rpc('gw_push_subscribe', { p_token: token, p_sub: sub }); fail(error); },
    subscribe(cb) { setInterval(() => { if (!document.hidden) cb(); }, 30000); },
  };
}

function demoApi() {
  const wehren = { musterdorf: 'Freiwillige Feuerwehr Musterdorf', neudorf: 'Freiwillige Feuerwehr Neudorf' };
  const eigenes = (code) => { try { return JSON.parse(store.get(`ffh-demo-wehr-${code}`)); } catch { return null; } };
  const info = (code) => (wehren[code] ? { code, wehr: wehren[code], kurz: 'Mängelmelder', bereiche: ['HLF 10', 'MTW', 'Gerätehaus', 'Sonstiges'], wappen: null, ...eigenes(code) } : null);
  const eigene = () => info(member?.replace('demo-', ''));
  const key = () => `ffh-demo-reports-${eigene()?.code}`; // jede Wehr hat ihre eigenen Meldungen
  const photos = new Map();
  const now = Date.now();
  const iso = (msAgo) => new Date(now - msAgo).toISOString();
  const seed = [
    { id: 'd1', created_at: iso(36e5 * 3), bereich: 'HLF 10', art: 'defekt', dringlichkeit: 'Sofort', text: 'Blaulicht hinten links geht nicht mehr an.', name: 'Jan', status: 'Gesehen', note: null, done_at: null },
    { id: 'd2', created_at: iso(864e5 * 2), bereich: 'Gerätehaus', art: 'fehlt', dringlichkeit: 'Bald', text: 'Im Lager fehlen Ersatz-Handschuhe Größe 10.', name: null, status: 'Teile bestellt', note: 'Sind bestellt, kommen nächste Woche.', done_at: null },
    { id: 'd3', created_at: iso(864e5 * 5), bereich: 'MTW', art: 'beschädigt', dringlichkeit: 'Kann warten', text: 'Sitzbezug Beifahrerseite eingerissen.', name: null, status: 'Gesendet', note: null, done_at: null },
    { id: 'd4', created_at: iso(864e5 * 9), bereich: 'HLF 10', art: 'fehlt', dringlichkeit: 'Bald', text: 'Taschenlampe im Fach G3 fehlt.', name: 'Lena', status: 'Erledigt', note: 'Neue Lampe liegt drin.', done_at: iso(864e5 * 6) },
  ];
  const start = () => (eigene()?.code === 'musterdorf' ? seed : []);
  const load = () => { try { return JSON.parse(store.get(key())) || start(); } catch { return start(); } };
  const save = (rows) => store.set(key(), JSON.stringify(rows));
  let listeners = [];
  const changed = () => listeners.forEach((cb) => cb());
  const TOKEN = 'demo-token';
  return {
    demo: true,
    async register(code, name) { return info(code) && name.trim().toLowerCase() === 'max könig' ? { token: `demo-${code}`, name: 'Max König', ...info(code) } : null; },
    async memberInfo() { return eigene(); },
    async wehrInfo(code) { return info(code); },
    async wehrSave(token, name, kurz, bereiche, bilder) {
      let { wappen } = eigene();
      if (bilder) {
        const alsText = (blob) => new Promise((ok) => { const f = new FileReader(); f.onload = () => ok(f.result); f.readAsDataURL(blob); });
        wappen = { '192.png': await alsText(bilder['192.png']), 'apple.png': await alsText(bilder['apple.png']) };
      }
      store.set(`ffh-demo-wehr-${eigene().code}`, JSON.stringify({ wehr: name, kurz, bereiche, wappen }));
      return eigene();
    },
    async wartung() { return false; },
    async list() {
      const cutoff = now - CFG.erledigtAusblendenNachTagen * 864e5;
      return load().filter((r) => r.status !== 'Erledigt' || Date.parse(r.done_at) > cutoff)
        .map((r) => ({ ...r, photo_url: photos.get(r.id) || null }));
    },
    async gibtEs(id) { return load().some((x) => x.id === id); },
    async create(id, r, photo) {
      const rows = load();
      rows.unshift({ id, created_at: new Date().toISOString(), ...r, status: 'Gesendet', note: null, done_at: null });
      if (photo) photos.set(id, URL.createObjectURL(photo));
      save(rows); changed();
    },
    async login(pin) { return pin === '123456' ? TOKEN : null; },
    async check(token) { return token === TOKEN; },
    async update(token, id, status, note) {
      if (token !== TOKEN) throw new Error('Nicht angemeldet');
      const rows = load(); const r = rows.find((x) => x.id === id);
      if (r) { r.status = status; r.note = note || null; r.done_at = status === 'Erledigt' ? (r.done_at || new Date().toISOString()) : null; }
      save(rows); changed();
    },
    async remove(token, id) {
      if (token !== TOKEN) throw new Error('Nicht angemeldet');
      save(load().filter((x) => x.id !== id)); changed();
    },
    async pushSubscribe() { throw new Error('Push geht im Demo-Modus nicht.'); },
    subscribe(cb) { listeners.push(cb); },
  };
}

/* ---------- Zustand ---------- */

let api;
let rows = [];
let token = store.get(GW_KEY);
let member = store.get(MEMBER_KEY);
let wehr = null; // Feuerwehr dieses Geräts: { code, wehr, kurz, bereiche, wappen, einladung }
try { wehr = JSON.parse(store.get(WEHR_KEY)); } catch { /* wird beim Start neu geholt */ }
// Weitere Accounts auf diesem Gerät: [{ member, token, name, wehr }]. Der aktive steht in den Schlüsseln oben.
let konten = [];
try { konten = JSON.parse(store.get(KONTEN_KEY)) || []; } catch { /* keine weiteren */ }
let photoBlob = null;
let fotoLaedt = null; // läuft, solange ein ausgewähltes Foto noch verkleinert wird
let versuch = null; // Meldung, deren Senden noch nicht bestätigt ist: { id, inhalt, foto }

const toast = (msg) => {
  const t = $('toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, 3500);
};

const fmt = (isoStr) => new Date(isoStr).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const urgRank = (u) => CFG.dringlichkeit.indexOf(u); // höher = dringender

/* ---------- Liste ---------- */

function card(r) {
  const si = CFG.status.indexOf(r.status);
  const done = r.status === 'Erledigt';
  const gw = token ? `
    <div class="gw" data-id="${esc(r.id)}">
      <div class="chips" role="radiogroup" aria-label="Status">${CFG.status.map((s, i) => `
        <label class="chip"><input type="radio" name="st-${esc(r.id)}" value="${esc(s)}"${i === si ? ' checked' : ''}>${esc(s)}</label>`).join('')}
      </div>
      <input type="text" class="gwnote" maxlength="500" placeholder="Notiz für alle (freiwillig)" value="${esc(r.note || '')}" aria-label="Notiz des Gerätewarts">
      <div class="row">
        <button type="button" class="big small gwsave">Speichern</button>
        <button type="button" class="ghost del gwdel">Löschen</button>
      </div>
    </div>` : '';
  return `
  <article class="card u-${esc(r.dringlichkeit)}${done ? ' done' : ''}">
    <div class="tags">
      <span class="tag veh">${esc(r.bereich)}</span>
      <span class="tag">${esc(r.art)}</span>
      <span class="tag ${esc(r.dringlichkeit)}">${esc(r.dringlichkeit)}</span>
    </div>
    <p class="txt">${esc(r.text)}</p>
    ${r.photo_url && /^(https:|blob:)/.test(r.photo_url) ? `<button type="button" class="thumb" data-src="${esc(r.photo_url)}"><img src="${esc(r.photo_url)}" alt="Foto zur Meldung" loading="lazy"></button>` : ''}
    <div class="meta">${esc(fmt(r.created_at))} · ${r.name ? esc(r.name) : 'anonym'}</div>
    <ol class="steps" aria-hidden="true">${CFG.status.map((s, i) => `<li class="${i <= si ? 'on' : ''}"></li>`).join('')}</ol>
    <p class="stat">${esc(r.status)}</p>
    ${r.note ? `<p class="note"><b>Gerätewart</b>${esc(r.note)}</p>` : ''}
    ${gw}
  </article>`;
}

function render() {
  const open = rows.filter((r) => r.status !== 'Erledigt')
    .sort((a, b) => urgRank(b.dringlichkeit) - urgRank(a.dringlichkeit) || b.created_at.localeCompare(a.created_at));
  const done = rows.filter((r) => r.status === 'Erledigt')
    .sort((a, b) => (b.done_at || '').localeCompare(a.done_at || ''));
  $('count').textContent = `${open.length} offen · ${done.length} erledigt`;
  $('list').innerHTML = (open.length ? open.map(card).join('') : '<p class="loadmsg">Keine offenen Mängel. 👍</p>')
    + (done.length ? `<p class="sep">Erledigt (wird nach ${CFG.erledigtAusblendenNachTagen} Tagen ausgeblendet)</p>${done.map(card).join('')}` : '');
}

async function reload() {
  const konto = member;
  try {
    const next = await api.list();
    if (member !== konto) return; // inzwischen anderer Account: diese Meldungen gehören nicht hierher
    $('loadmsg').hidden = true;
    // Nur bei Änderungen neu zeichnen, sonst gehen Eingaben des Gerätewarts verloren.
    if (JSON.stringify(next) !== JSON.stringify(rows)) { rows = next; render(); }
  } catch (e) {
    $('loadmsg').hidden = false;
    $('loadmsg').textContent = 'Meldungen konnten nicht geladen werden. Internet prüfen und Seite neu laden.';
  }
}
let reloadTimer;
const reloadSoon = () => { clearTimeout(reloadTimer); reloadTimer = setTimeout(reload, 300); };

/* ---------- Formular ---------- */

const chipGroup = (el, name, items, checked) => {
  el.innerHTML = items.map((v) => `<label class="chip"><input type="radio" name="${name}" value="${esc(v)}"${v === checked ? ' checked' : ''}>${esc(v)}</label>`).join('');
};
const picked = (name) => document.querySelector(`input[name="${name}"]:checked`)?.value || '';

function resetForm() {
  chipGroup($('f-bereich'), 'bereich', wehr?.bereiche || []);
  chipGroup($('f-art'), 'art', CFG.arten);
  chipGroup($('f-dring'), 'dring', CFG.dringlichkeit, 'Bald');
  $('f-text').value = '';
  $('f-err').textContent = '';
  setPhoto(null);
  versuch = null;
  $('f-name').value = store.get(NAME_KEY) || '';
}

function setPhoto(blob) {
  photoBlob = blob;
  fotoLaedt = null;
  const p = $('f-preview');
  const img = p.querySelector('img');
  if (img.src.startsWith('blob:')) URL.revokeObjectURL(img.src);
  if (blob) { img.src = URL.createObjectURL(blob); p.hidden = false; } else { img.removeAttribute('src'); p.hidden = true; $('f-foto').value = ''; }
}

async function shrink(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('Foto geht nicht'))), 'image/jpeg', 0.8));
}

/* ---------- Gerätewart ---------- */

function setGw(t) {
  token = t; store.set(GW_KEY, t);
  $('gwbar').hidden = !t;
  $('gwopen').hidden = !!t;
  $('gwform').hidden = true;
  if (!t) wehrFormular(false);
  // Ob dieses Gerät den Wartungsplaner öffnen darf, entscheidet nur die Datenbank.
  $('wartung').hidden = true;
  if (t) api.wartung().then((ja) => { if (token === t) $('wartung').hidden = !ja; }).catch(() => { /* offline: kein Button */ });
  render();
}

const b64ToBytes = (b64) => {
  const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

async function enablePush() {
  const info = $('pushinfo');
  info.hidden = false;
  if (isIos() && !isStandalone()) { info.textContent = 'Auf dem iPhone zuerst über „Teilen“ > „Zum Home-Bildschirm“ hinzufügen, dann die App von dort öffnen und hier erneut tippen.'; return; }
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) { info.textContent = 'Dieses Gerät oder dieser Browser kann keine Push-Nachrichten.'; return; }
  if (!CFG.vapidPublicKey) { info.textContent = 'Push ist noch nicht eingerichtet (VAPID-Schlüssel fehlt in config.js).'; return; }
  try {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { info.textContent = 'Push wurde nicht erlaubt. In den Einstellungen des Handys erlauben.'; return; }
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription())
      || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(CFG.vapidPublicKey) });
    await api.pushSubscribe(token, sub.toJSON());
    store.set(PUSH_KEY, wehr.code);
    info.textContent = 'Push ist an. Bei jeder neuen Meldung kommt eine Nachricht auf dieses Handy.';
  } catch (e) {
    info.textContent = 'Push einschalten hat nicht geklappt: ' + e.message;
  }
}

// Push auf diesem Gerät abschalten, außer er gehört zu einer anderen Wehr. Den alten Eintrag löscht der Server beim nächsten Versand.
async function pushAus(code) {
  if (![null, code].includes(store.get(PUSH_KEY))) return;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    await (await reg?.pushManager?.getSubscription())?.unsubscribe();
    store.set(PUSH_KEY, null);
    $('pushinfo').hidden = true;
  } catch { /* dann bleibt Push an */ }
}

/* ---------- Feuerwehr ---------- */

// Code aus einem Einladungslink (…/?w=code) oder direkt eingetippt. Der Link darf auch mitten in einer Nachricht stehen.
const codeAus = (text) => (text.match(/[?&]w=([^&#\s]+)/i)?.[1] ?? text.trim()).toLowerCase();
const linkCode = /[?&]w=/i.test(location.search) ? codeAus(location.search) : '';

const wappenUrl = (w, datei) => {
  const ort = w?.wappen;
  if (!ort) return `icons/neutral/${datei}`;
  if (typeof ort === 'object') return ort[datei]; // Demo-Modus
  return `${/^https:/.test(ort) ? ort : `${CFG.supabaseUrl}/storage/v1/object/public/wappen/${ort}`}/${datei}`;
};

// Name und Wappen im Kopf der Seite und für den Startbildschirm
let gezeigt = null; // Code der Wehr, die gerade oben steht
function zeigeWehr(w) {
  gezeigt = w?.code ?? null;
  $('wehrname').textContent = w?.wehr || 'Für Feuerwehren';
  datenschutz.hidden = !w || WIE_BISHER.includes(w.code);
  document.title = w?.wehr ? `Mängelmelder ${w.wehr}` : 'Feuerwehr Mängelmelder';
  $('wappen').src = wappenUrl(w, '192.png');
  document.querySelector('link[rel="apple-touch-icon"]').href = wappenUrl(w, 'apple.png');
  document.querySelector('meta[name="apple-mobile-web-app-title"]').content = w?.kurz || 'Mängelmelder';
  manifestFuer(w?.code);
}

// Beschreibung für „App installieren“. Ändert sie sich, gilt eine frühere Frage des Browsers nicht mehr.
function manifestFuer(code) {
  const link = document.querySelector('link[rel="manifest"]');
  const href = code && CFG.supabaseUrl
    ? `${CFG.supabaseUrl}/rest/v1/rpc/wehr_manifest?${new URLSearchParams({ p_code: code, p_app: new URL('./', location.href).href, apikey: CFG.supabaseAnonKey })}`
    : 'manifest.webmanifest';
  if (link.getAttribute('href') === href) return;
  link.href = href;
  installFrage = null;
  installZeigen();
}

function setWehr(w) {
  const vorher = String(wehr?.bereiche);
  wehr = w && { code: w.code, wehr: w.wehr, kurz: w.kurz, bereiche: w.bereiche, wappen: w.wappen, einladung: w.einladung ?? wehr?.einladung };
  store.set(WEHR_KEY, wehr && JSON.stringify(wehr));
  const andere = gezeigt && gezeigt !== wehr?.code;
  zeigeWehr(wehr);
  $('einladen').hidden = !wehr;
  kontenZeigen();
  if (String(wehr?.bereiche) !== vorher) chipGroup($('f-bereich'), 'bereich', wehr?.bereiche || []);
  if (andere) { $('form').hidden = true; $('openform').hidden = false; resetForm(); } // angefangene Meldung gehörte zur anderen Wehr
}

/* ---------- Mehrere Accounts auf einem Gerät ---------- */

const neuerAccount = location.search === '?neu';
const WIE_BISHER = ['helse']; // diese Wehren sehen „Zweiten Account hinzufügen“ und die Datenschutz-Hinweise zur Testversion nicht, und Push bleibt nach dem Abmelden an

const kontenLeiste = document.createElement('nav');
kontenLeiste.className = 'konten';
kontenLeiste.setAttribute('aria-label', 'Account wechseln');
document.querySelector('header').after(kontenLeiste);
const kontoNeu = document.createElement('button');
kontoNeu.type = 'button';
kontoNeu.className = 'link';
kontoNeu.textContent = 'Zweiten Account hinzufügen';
$('einladen').after(kontoNeu);
const kontoWeg = document.createElement('button');
kontoWeg.type = 'button';
kontoWeg.className = 'link';
kontoNeu.after(kontoWeg);
const datenschutz = document.createElement('p');
datenschutz.innerHTML = '<a class="link" href="datenschutz.html">Datenschutz</a>';
document.querySelector('footer').append(datenschutz);

// Legt den aktiven Account zur Seite und holt den mit diesem Code nach vorn, falls es ihn auf dem Gerät schon gibt
function kontoWechseln(code) {
  const neu = konten.find((k) => k.wehr.code === code);
  konten = konten.filter((k) => k !== neu);
  if (member && wehr) konten.push({ member, token, name: store.get(NAME_KEY), wehr });
  member = neu?.member ?? null;
  token = neu?.token ?? null;
  wehr = neu?.wehr ?? null;
  store.set(MEMBER_KEY, member);
  store.set(GW_KEY, token);
  store.set(NAME_KEY, neu?.name ?? null);
  store.set(WEHR_KEY, wehr && JSON.stringify(wehr));
  store.set(KONTEN_KEY, konten.length ? JSON.stringify(konten) : null);
}

// Wechseln und neu laden. Bis dahin ist nichts mehr zu sehen, damit keine Meldung bei der falschen Wehr landet.
function wechseln(code) {
  if (code !== wehr?.code || !member) kontoWechseln(code);
  $('app').hidden = $('gwbar').hidden = true;
  const los = () => location.replace('./');
  los();
  setInterval(los, 3000); // falls das Laden abgebrochen wurde
}

// Die Leiste zum Wechseln gibt es nur, wenn das Gerät mehr als einen Account hat
function kontenZeigen() {
  kontenLeiste.hidden = !konten.length;
  kontenLeiste.innerHTML = [wehr, ...konten.map((k) => k.wehr)].filter(Boolean).sort((a, b) => a.code.localeCompare(b.code))
    .map((w) => `<button type="button" class="ghost" data-code="${esc(w.code)}"${w.code === wehr?.code ? ' aria-current="true"' : ''}>${esc(w.wehr)}</button>`).join('');
  kontoNeu.hidden = !wehr || konten.length > 0 || neuerAccount || WIE_BISHER.includes(wehr.code);
  kontoWeg.hidden = !wehr || !konten.length;
  kontoWeg.dataset.sure = '';
  kontoWeg.textContent = 'Diesen Account vom Gerät entfernen';
}

/* ---------- Einladen und installieren ---------- */

let installFrage = null; // Frage „App installieren?“ des Browsers, gibt es nicht auf dem iPhone

function installZeigen() {
  const android = /android/i.test(navigator.userAgent);
  $('install').hidden = isStandalone() || !(installFrage || isIos() || android);
  $('installbtn').hidden = !installFrage;
  $('installweg').innerHTML = installFrage ? '' : (isIos()
    ? ['Auf „Teilen“ tippen (Viereck mit Pfeil nach oben). Ist es nicht zu sehen, zuerst auf die drei Punkte tippen.', '„Zum Home-Bildschirm“ wählen und bestätigen.', 'Die App vom Startbildschirm öffnen und erst dort den Namen eingeben.']
    : ['Im Browser oben rechts auf die drei Punkte tippen.', '„App installieren“ oder „Zum Startbildschirm hinzufügen“ wählen.']
  ).map((x) => `<li>${x}</li>`).join('');
}

async function einladen() {
  const url = new URL(`./?w=${wehr.einladung || wehr.code}`, location.href).href; // ein Link für alle, der Name entscheidet über die Wehr
  const text = `Mängelmelder ${wehr.wehr}: Link antippen, App ablegen und Vor- und Nachnamen eingeben.`;
  // Handy: Teilen-Menü mit WhatsApp und Co. PC: Link kopieren
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try { await navigator.share({ text, url }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  try {
    await navigator.clipboard.writeText(`${text} ${url}`);
    toast('Einladung kopiert. Jetzt zum Beispiel in WhatsApp einfügen.');
  } catch { prompt('Diesen Link kopieren und verschicken:', url); }
}

/* ---------- Einstellungen der Feuerwehr ---------- */

let wappenBilder = null;

// Wappen in allen Größen, die Handys brauchen. anteil = wie viel vom Bild das Wappen füllt, damit runde Symbole nichts abschneiden
async function wappenAus(file) {
  const img = new Image();
  img.src = URL.createObjectURL(file);
  try {
    await img.decode();
    const b = img.naturalWidth || 512;
    const h = img.naturalHeight || 512;
    const bild = (groesse, anteil, weiss) => new Promise((ok, no) => {
      const c = document.createElement('canvas');
      c.width = c.height = groesse;
      const x = c.getContext('2d');
      if (weiss) { x.fillStyle = '#fff'; x.fillRect(0, 0, groesse, groesse); }
      const k = (groesse * anteil) / Math.max(b, h);
      x.imageSmoothingQuality = 'high';
      x.drawImage(img, (groesse - b * k) / 2, (groesse - h * k) / 2, b * k, h * k);
      c.toBlob((blob) => (blob ? ok(blob) : no(new Error('Bild geht nicht'))), 'image/png');
    });
    return { '192.png': await bild(192, 1), '512.png': await bild(512, 1), 'maske.png': await bild(512, 0.64, true), 'apple.png': await bild(180, 0.88, true) };
  } finally { URL.revokeObjectURL(img.src); }
}

function wappenVorschau(bilder) {
  wappenBilder = bilder;
  const img = $('w-bild');
  if (img.src.startsWith('blob:')) URL.revokeObjectURL(img.src);
  img.src = bilder ? URL.createObjectURL(bilder['apple.png']) : wappenUrl(wehr, 'apple.png');
}

function wehrFormular(auf) {
  $('wehrform').hidden = !auf;
  if (!auf) return;
  $('w-datei').value = '';
  $('w-err').textContent = '';
  $('w-name').value = wehr.wehr;
  $('w-kurz').value = $('w-bildname').textContent = wehr.kurz;
  $('w-bereiche').value = wehr.bereiche.join('\n');
  wappenVorschau(null);
  $('wehrform').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/* ---------- Name registrieren ---------- */

function setMember(t) {
  member = t; store.set(MEMBER_KEY, t);
  $('gate').hidden = !!t;
  $('app').hidden = !t;
  // Neu dabei: Installieren steht oben. Schon registriert: unten, damit es nicht stört
  (t ? document.querySelector('footer') : $('gate'))[t ? 'append' : 'prepend']($('install'));
}

async function openApp() {
  if (token) {
    const pin = token;
    try { if (!(await api.check(pin)) && token === pin) token = null; } catch { /* offline: Token behalten */ }
  }
  setGw(token);
  await reload();
  api.subscribe(reloadSoon);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) reload(); });
}

/* ---------- Start ---------- */

{
  // Link oder Symbol einer Wehr, bei der dieses Gerät schon einen Account hat: gleich dorthin wechseln
  if (linkCode && wehr?.code !== linkCode && konten.some((k) => k.wehr.code === linkCode)) kontoWechseln(linkCode);
  setMember(member);
  setWehr(member ? wehr : null);
  if (linkCode) manifestFuer(linkCode);
  resetForm();
  const codeVorgeben = () => {
    const code = linkCode || (neuerAccount && wehr?.einladung) || '';
    if (code) $('gatecode').value = code;
    $('gatecodefeld').hidden = !!code;
  };
  codeVorgeben();

  const registrieren = async (code) => {
    const btn = $('gatesend');
    if (btn.disabled) return; // läuft schon
    btn.disabled = true;
    $('gateerr').textContent = '';
    $('gatewahl').hidden = true;
    try {
      const m = await api.register(code, $('gatename').value);
      if (!m) {
        const gemeinsam = (await api.wehrInfo(code))?.gemeinsam;
        $('gateerr').textContent = gemeinsam ? 'Dieser Name ist nicht hinterlegt. Bitte Vor- und Nachnamen prüfen.' : 'Code oder Name ist nicht hinterlegt.';
        if (!gemeinsam) $('gatecodefeld').hidden = false;
        return;
      }
      if (m.auswahl) { // Der Name steht in mehreren Wehren
        $('gatewahl').innerHTML = '<p>Du bist mehrmals eingetragen. Wohin möchtest du?</p>'
          + m.auswahl.map((x) => `<button type="button" class="ghost" data-code="${esc(x.code)}">${esc(x.wehr)}</button>`).join('');
        $('gatewahl').hidden = false;
        return;
      }
      if (wehr?.code !== m.code) { kontoWechseln(m.code); token = null; store.set(GW_KEY, null); } // andere Wehr, andere Gerätewart-PIN
      setMember(m.token);
      setWehr(m);
      store.set(NAME_KEY, m.name);
      resetForm();
      if (neuerAccount) history.replaceState(null, '', './');
      await openApp();
    } catch (ex) {
      $('gateerr').textContent = /Versuche/.test(ex.message) ? ex.message : 'Prüfung hat nicht geklappt. Internet prüfen und nochmal versuchen.';
    } finally { btn.disabled = false; }
  };
  $('gateform').addEventListener('submit', (e) => { e.preventDefault(); registrieren(codeAus($('gatecode').value)); });
  $('gatewahl').addEventListener('click', (e) => { const code = e.target.closest('button')?.dataset.code; if (code) registrieren(code); });
  $('gatename').addEventListener('input', () => { $('gatewahl').hidden = true; });

  $('openform').addEventListener('click', () => {
    $('form').hidden = false; $('openform').hidden = true;
    $('form').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('f-cancel').addEventListener('click', () => { $('form').hidden = true; $('openform').hidden = false; resetForm(); });

  $('f-foto').addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setPhoto(null);
    $('f-err').textContent = '';
    // Wird das Foto inzwischen entfernt oder ersetzt, zählt dieses hier nicht mehr
    const dieses = shrink(f)
      .then((blob) => { if (fotoLaedt === dieses) setPhoto(blob); })
      .catch(() => { if (fotoLaedt === dieses) { fotoLaedt = null; $('f-err').textContent = 'Das Foto konnte nicht gelesen werden.'; } });
    fotoLaedt = dieses;
  });
  $('f-fotoweg').addEventListener('click', () => setPhoto(null));

  $('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = {
      bereich: picked('bereich'), art: picked('art'), dringlichkeit: picked('dring'),
      text: $('f-text').value.trim(), name: $('f-name').value.trim() || null,
    };
    const err = !r.bereich ? 'Bitte Fahrzeug oder Bereich wählen.'
      : !r.art ? 'Bitte wählen: defekt, beschädigt oder fehlt.'
      : r.text.length < 3 ? 'Bitte kurz beschreiben, was los ist.' : '';
    $('f-err').textContent = err;
    if (err) return;
    const btn = $('f-send'); btn.disabled = true; btn.textContent = 'Wird gesendet …';
    const fuer = gezeigt;
    const konto = member;
    try {
      if (fotoLaedt) {
        await fotoLaedt;
        if (!photoBlob) return; // Foto nicht lesbar oder abgebrochen, Hinweis steht im Formular
      }
      // Die Meldung geht nur raus, wenn dieses Gerät wirklich bei der Wehr angemeldet ist, die beim Schreiben oben stand
      const info = await api.memberInfo();
      if (info?.code !== fuer || gezeigt !== fuer || member !== konto) throw new Error('Anmeldung hat sich geändert, Seite neu laden');
      // Nochmal senden behält die Nummer, damit nichts doppelt ankommt. Wurde etwas geändert und die alte Fassung ist schon da, ist es eine neue Meldung.
      const inhalt = JSON.stringify(r);
      if (versuch && (versuch.foto !== photoBlob || (versuch.inhalt !== inhalt && await api.gibtEs(versuch.id)))) versuch = null;
      versuch = { id: versuch?.id ?? crypto.randomUUID(), inhalt, foto: photoBlob };
      await api.create(versuch.id, r, photoBlob);
      store.set(NAME_KEY, r.name);
      $('form').hidden = true; $('openform').hidden = false;
      resetForm();
      toast('Danke! Die Meldung ist beim Gerätewart.');
      reload();
      scrollTo({ top: 0, behavior: 'smooth' });
    } catch (ex) {
      $('f-err').textContent = 'Senden hat nicht geklappt. Bitte nochmal versuchen. (' + ex.message + ')';
    } finally {
      btn.disabled = false; btn.textContent = 'Meldung senden';
    }
  });

  $('list').addEventListener('click', async (e) => {
    const th = e.target.closest('.thumb');
    if (th) { $('zoom').querySelector('img').src = th.dataset.src; $('zoom').hidden = false; return; }
    const box = e.target.closest('.gw');
    if (!box) return;
    const id = box.dataset.id;
    try {
      if (e.target.closest('.gwsave')) {
        const st = box.querySelector('input[type=radio]:checked')?.value;
        await api.update(token, id, st, box.querySelector('.gwnote').value.trim());
        toast('Gespeichert: ' + st);
        reload();
      } else if (e.target.closest('.gwdel')) {
        const b = e.target.closest('.gwdel');
        if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Wirklich löschen?'; return; }
        await api.remove(token, id);
        toast('Meldung gelöscht.');
        reload();
      }
    } catch (ex) {
      if (/angemeldet/i.test(ex.message)) { setGw(null); toast('Bitte als Gerätewart neu anmelden.'); } else toast('Fehler: ' + ex.message);
    }
  });
  $('zoom').addEventListener('click', () => { $('zoom').hidden = true; });

  $('gwopen').addEventListener('click', () => { $('gwform').hidden = !$('gwform').hidden; if (!$('gwform').hidden) $('gwpin').focus(); });
  $('gwform').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('gwerr').textContent = '';
    try {
      const t = await api.login($('gwpin').value.trim());
      $('gwpin').value = '';
      if (!t) { $('gwerr').textContent = 'PIN falsch.'; return; }
      setGw(t);
      toast('Angemeldet als Gerätewart.');
      scrollTo({ top: 0, behavior: 'smooth' });
    } catch (ex) { $('gwerr').textContent = ex.message; }
  });
  $('logout').addEventListener('click', () => {
    setGw(null);
    toast('Abgemeldet.');
    if (wehr && !WIE_BISHER.includes(wehr.code)) pushAus(wehr.code);
  });
  $('pushbtn').addEventListener('click', enablePush);

  $('wehrbtn').addEventListener('click', () => { if (wehr) wehrFormular($('wehrform').hidden); });
  $('w-cancel').addEventListener('click', () => wehrFormular(false));
  $('w-kurz').addEventListener('input', () => { $('w-bildname').textContent = $('w-kurz').value; });
  $('w-datei').addEventListener('change', async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    $('w-err').textContent = '';
    try { wappenVorschau(await wappenAus(f)); } catch { $('w-err').textContent = 'Das Bild konnte nicht gelesen werden. Bitte ein PNG oder JPG nehmen.'; }
  });
  $('wehrform').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('w-name').value.trim();
    const kurz = $('w-kurz').value.trim();
    const bereiche = [...new Set($('w-bereiche').value.split('\n').map((x) => x.trim()).filter(Boolean))];
    const err = name.length < 3 ? 'Bitte den Namen der Feuerwehr eingeben.' : kurz.length < 2 ? 'Bitte einen Namen für das Symbol eingeben.' : !bereiche.length ? 'Bitte mindestens ein Fahrzeug oder einen Bereich eintragen.' : '';
    $('w-err').textContent = err;
    if (err) return;
    const btn = $('w-send'); btn.disabled = true;
    try {
      setWehr(await api.wehrSave(token, name, kurz, bereiche, wappenBilder));
      wehrFormular(false);
      toast('Gespeichert.');
    } catch (ex) {
      if (/angemeldet/i.test(ex.message)) { setGw(null); toast('Bitte als Gerätewart neu anmelden.'); } else $('w-err').textContent = 'Speichern hat nicht geklappt. (' + ex.message + ')';
    } finally { btn.disabled = false; }
  });
  $('wappen').addEventListener('error', () => { if (!$('wappen').src.endsWith('/icons/neutral/192.png')) $('wappen').src = 'icons/neutral/192.png'; });

  $('einladen').addEventListener('click', einladen);

  kontenLeiste.addEventListener('click', (e) => {
    const code = e.target.closest('button')?.dataset.code;
    if (!code) return;
    wechseln(code);
  });
  kontoNeu.addEventListener('click', () => { location.href = './?neu'; });
  kontoWeg.addEventListener('click', async () => {
    if (kontoWeg.dataset.sure !== '1') { kontoWeg.dataset.sure = '1'; kontoWeg.textContent = `„${wehr.wehr}“ wirklich entfernen?`; return; }
    kontoWeg.disabled = true;
    await pushAus(wehr.code);
    member = null; // damit kontoWechseln diesen Account nicht zur Seite legt
    wechseln(konten[0].wehr.code);
  });
  // In einem anderen Fenster gewechselt: hier auch
  addEventListener('storage', (e) => { if (e.key === KONTEN_KEY) location.replace('./'); });

  // Installieren
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installFrage = e; installZeigen(); });
  addEventListener('appinstalled', () => { installFrage = null; $('install').hidden = true; toast('Die App ist installiert.'); });
  $('installbtn').addEventListener('click', async () => {
    const frage = installFrage;
    if (!frage) return;
    installFrage = null; // der Browser erlaubt jede Frage nur einmal
    frage.prompt();
    await frage.userChoice;
    installZeigen();
  });
  installZeigen();

  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});

  try {
    api = CFG.supabaseUrl ? await supabaseApi() : demoApi();
  } catch {
    $('loadmsg').textContent = $('gateerr').textContent = 'App konnte nicht starten. Internet prüfen und Seite neu laden.';
  }
  if (api) {
    $('demo').hidden = !api.demo;
    $('gatesend').disabled = false;
    if (member) {
      try {
        const konto = member;
        const info = await api.memberInfo();
        if (member === konto) { // sonst inzwischen gewechselt
          if (!info) setMember(null);
          setWehr(info);
          codeVorgeben();
        }
      } catch { /* offline: Registrierung behalten */ }
    }
    if (member && wehr && (neuerAccount || (linkCode && ![wehr.code, wehr.einladung].includes(linkCode)))) {
      // Zweiter Account oder Einladung einer anderen Feuerwehr: erst nach dem Registrieren wechseln
      $('gatewechsel').innerHTML = `Dieses Gerät ist bei „${esc(wehr.wehr)}“ angemeldet. Das bleibt so. Nach dem Bestätigen kannst du oben zwischen beiden wechseln. <a href="./">Abbrechen</a>`;
      $('gatewechsel').hidden = $('gate').hidden = false;
      $('app').hidden = $('einladen').hidden = kontoNeu.hidden = kontoWeg.hidden = true;
    } else if (member) await openApp();
    if (linkCode && !$('gate').hidden) {
      // Schon vor dem Registrieren zeigen, zu welcher Wehr die Einladung gehört
      try {
        const info = await api.wehrInfo(linkCode);
        if ($('gate').hidden) { /* inzwischen registriert */ } else if (info) zeigeWehr(info);
        else { zeigeWehr(wehr); $('gateerr').textContent = 'Diesen Einladungslink gibt es nicht.'; $('gatecodefeld').hidden = false; }
      } catch { /* offline */ }
    }
  }
}
