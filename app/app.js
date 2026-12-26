import { CFG } from './config.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const GW_KEY = 'ffh-gw-token';
const NAME_KEY = 'ffh-name';
const MEMBER_KEY = 'ffh-member-token';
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
    if (token && /\/rpc\/wartung_button/.test(String(input))) headers.set('x-gw-token', token);
    return fetch(input, { ...init, headers });
  };
  const sb = createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, { auth: { persistSession: false }, global: { fetch: memberFetch } });
  const fail = (error) => { if (error) throw new Error(error.message || 'Fehler beim Server'); };
  return {
    demo: false,
    async register(name) { const { data, error } = await sb.rpc('member_register', { p_name: name }); fail(error); return data; },
    async memberCheck() { const { data, error } = await sb.rpc('member_ok'); fail(error); return !!data; },
    async wartung() { const { data, error } = await sb.rpc('wartung_button'); fail(error); return !!data; },
    async list() {
      const cutoff = new Date(Date.now() - CFG.erledigtAusblendenNachTagen * 864e5).toISOString();
      const { data, error } = await sb.from('reports').select('*')
        .or(`status.neq.Erledigt,done_at.gt.${cutoff}`)
        .order('created_at', { ascending: false }).limit(500);
      fail(error);
      return data.map((r) => ({ ...r, photo_url: r.photo_path ? sb.storage.from('fotos').getPublicUrl(r.photo_path).data.publicUrl : null }));
    },
    async create(r, photo) {
      let photo_path = null;
      if (photo) {
        photo_path = `${crypto.randomUUID()}.jpg`;
        const { error } = await sb.storage.from('fotos').upload(photo_path, photo, { contentType: 'image/jpeg', upsert: false });
        fail(error);
      }
      const { data, error } = await sb.from('reports').insert({ ...r, photo_path }).select('id').single();
      fail(error);
      sb.functions.invoke('notify', { body: { id: data.id } }).catch(() => {});
      return data.id;
    },
    async login(pin) { const { data, error } = await sb.rpc('gw_login', { p_pin: pin }); fail(error); return data; },
    async check(token) { const { data, error } = await sb.rpc('gw_check', { p_token: token }); fail(error); return !!data; },
    async update(token, id, status, note) { const { error } = await sb.rpc('gw_update', { p_token: token, p_id: id, p_status: status, p_note: note }); fail(error); },
    async remove(token, id) { const { error } = await sb.rpc('gw_delete', { p_token: token, p_id: id }); fail(error); },
    async pushSubscribe(token, sub) { const { error } = await sb.rpc('gw_push_subscribe', { p_token: token, p_sub: sub }); fail(error); },
    subscribe(cb) { setInterval(() => { if (!document.hidden) cb(); }, 30000); },
  };
}

function demoApi() {
  const KEY = 'ffh-demo-reports';
  const photos = new Map();
  const now = Date.now();
  const iso = (msAgo) => new Date(now - msAgo).toISOString();
  const seed = [
    { id: 'd1', created_at: iso(36e5 * 3), bereich: 'HLF 10', art: 'defekt', dringlichkeit: 'Sofort', text: 'Blaulicht hinten links geht nicht mehr an.', name: 'Jan', status: 'Gesehen', note: null, done_at: null },
    { id: 'd2', created_at: iso(864e5 * 2), bereich: 'Gerätehaus', art: 'fehlt', dringlichkeit: 'Bald', text: 'Im Lager fehlen Ersatz-Handschuhe Größe 10.', name: null, status: 'Teile bestellt', note: 'Sind bestellt, kommen nächste Woche.', done_at: null },
    { id: 'd3', created_at: iso(864e5 * 5), bereich: 'MTW', art: 'beschädigt', dringlichkeit: 'Kann warten', text: 'Sitzbezug Beifahrerseite eingerissen.', name: null, status: 'Gesendet', note: null, done_at: null },
    { id: 'd4', created_at: iso(864e5 * 9), bereich: 'HLF 10', art: 'fehlt', dringlichkeit: 'Bald', text: 'Taschenlampe im Fach G3 fehlt.', name: 'Lena', status: 'Erledigt', note: 'Neue Lampe liegt drin.', done_at: iso(864e5 * 6) },
  ];
  const load = () => { try { return JSON.parse(store.get(KEY)) || seed; } catch { return seed; } };
  const save = (rows) => store.set(KEY, JSON.stringify(rows));
  let listeners = [];
  const changed = () => listeners.forEach((cb) => cb());
  const TOKEN = 'demo-token';
  return {
    demo: true,
    async register(name) { return name.trim().toLowerCase() === 'max könig' ? { token: 'demo-member', name: 'Max König' } : null; },
    async memberCheck() { return member === 'demo-member'; },
    async wartung() { return false; },
    async list() {
      const cutoff = now - CFG.erledigtAusblendenNachTagen * 864e5;
      return load().filter((r) => r.status !== 'Erledigt' || Date.parse(r.done_at) > cutoff)
        .map((r) => ({ ...r, photo_url: photos.get(r.id) || null }));
    },
    async create(r, photo) {
      const rows = load();
      const id = 'd' + Date.now();
      rows.unshift({ id, created_at: new Date().toISOString(), ...r, status: 'Gesendet', note: null, done_at: null });
      if (photo) photos.set(id, URL.createObjectURL(photo));
      save(rows); changed(); return id;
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
let photoBlob = null;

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
  try {
    const next = await api.list();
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
  chipGroup($('f-bereich'), 'bereich', CFG.bereiche);
  chipGroup($('f-art'), 'art', CFG.arten);
  chipGroup($('f-dring'), 'dring', CFG.dringlichkeit, 'Bald');
  $('f-text').value = '';
  $('f-err').textContent = '';
  setPhoto(null);
  $('f-name').value = store.get(NAME_KEY) || '';
}

function setPhoto(blob) {
  photoBlob = blob;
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
    info.textContent = 'Push ist an. Bei jeder neuen Meldung kommt eine Nachricht auf dieses Handy.';
  } catch (e) {
    info.textContent = 'Push einschalten hat nicht geklappt: ' + e.message;
  }
}

/* ---------- Name registrieren ---------- */

function setMember(t) {
  member = t; store.set(MEMBER_KEY, t);
  $('gate').hidden = !!t;
  $('app').hidden = !t;
}

async function openApp() {
  if (token) {
    try { if (!(await api.check(token))) token = null; } catch { /* offline: Token behalten */ }
  }
  setGw(token);
  await reload();
  api.subscribe(reloadSoon);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) reload(); });
}

/* ---------- Start ---------- */

{
  resetForm();
  setMember(member);

  $('gateform').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('gatesend'); btn.disabled = true;
    $('gateerr').textContent = '';
    try {
      const m = await api.register($('gatename').value);
      if (!m) { $('gateerr').textContent = 'Ungültiger Name'; return; }
      setMember(m.token);
      store.set(NAME_KEY, m.name);
      resetForm();
      await openApp();
    } catch (ex) {
      $('gateerr').textContent = /Versuche/.test(ex.message) ? ex.message : 'Prüfung hat nicht geklappt. Internet prüfen und nochmal versuchen.';
    } finally { btn.disabled = false; }
  });

  $('openform').addEventListener('click', () => {
    $('form').hidden = false; $('openform').hidden = true;
    $('form').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('f-cancel').addEventListener('click', () => { $('form').hidden = true; $('openform').hidden = false; resetForm(); });

  $('f-foto').addEventListener('change', async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try { setPhoto(await shrink(f)); } catch { $('f-err').textContent = 'Das Foto konnte nicht gelesen werden.'; }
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
    try {
      await api.create(r, photoBlob);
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
  $('logout').addEventListener('click', () => { setGw(null); toast('Abgemeldet.'); });
  $('pushbtn').addEventListener('click', enablePush);

  // Installations-Hinweis
  let deferred;
  addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); deferred = e;
    const p = $('install');
    p.innerHTML = '<button type="button" class="ghost" id="installbtn">App auf dem Startbildschirm ablegen</button>';
    p.hidden = false;
    $('installbtn').addEventListener('click', async () => { deferred.prompt(); await deferred.userChoice; p.hidden = true; });
  });
  if (isIos() && !isStandalone()) {
    $('install').textContent = 'Tipp: Unten auf „Teilen“ tippen und „Zum Home-Bildschirm“ wählen. Dann ist die App wie eine normale App da.';
    $('install').hidden = false;
  }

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
      try { if (!(await api.memberCheck())) setMember(null); } catch { /* offline: Registrierung behalten */ }
    }
    if (member) await openApp();
  }
}
