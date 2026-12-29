-- Mängelmelder für Feuerwehren – Datenbank
-- Komplett im Supabase SQL Editor ausführen (siehe README.md). Kann mehrfach laufen.
-- Eine Datenbank von vor der Trennung nach Feuerwehren wird dabei umgestellt, alles Vorhandene gehört dann zu "helse".
-- Danach eine Wehr anlegen:  select public.wehr_add('code', 'Name der Feuerwehr', 'PIN');   (PIN: 4 bis 12 Ziffern)

create extension if not exists pgcrypto with schema extensions;

-- ---------- Feuerwehren ----------
-- Jede Wehr hat einen Code (Kleinbuchstaben, Ziffern, Bindestrich). Alle anderen Daten hängen an genau einer Wehr.
create table if not exists public.wehren (
  id         uuid primary key default gen_random_uuid(),
  code       text not null unique check (code ~ '^[a-z0-9][a-z0-9-]{1,29}$'),
  name       text not null check (char_length(btrim(name)) between 3 and 80),
  -- Name unter dem Symbol auf dem Startbildschirm
  kurz       text not null default 'Mängelmelder' check (char_length(btrim(kurz)) between 2 and 15),
  -- Fahrzeuge und Bereiche zur Auswahl beim Melden
  bereiche   text[] not null default array['Fahrzeug', 'Gerätehaus', 'Sonstiges'],
  -- Ordner mit 192.png, 512.png, maske.png und apple.png: "code/uuid" im Speicher "wappen" oder eine ganze Adresse. Leer = neutrales Symbol
  wappen     text,
  created_at timestamptz not null default now()
);
alter table public.wehren enable row level security;
revoke all on public.wehren from anon, authenticated;

-- Umstellung einer alten Datenbank (nur eine Wehr). Läuft nur, wenn die Spalte wehr_id noch fehlt.
do $$
declare w uuid;
begin
  if to_regclass('public.members') is null or exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'members' and column_name = 'wehr_id'
  ) then return; end if;

  insert into public.wehren (code, name, kurz, bereiche, wappen) values ('helse', 'Freiwillige Feuerwehr Helse', 'Mängel FFH',
    array['HLF 10', 'MTW', 'Gerätehaus', 'Sonstiges'], 'https://feuerwehr-maengelmelder.de/icons/helse') returning id into w;

  alter table public.members add column wehr_id uuid references public.wehren (id) on delete cascade;
  update public.members set wehr_id = w;
  alter table public.members alter column wehr_id set not null;
  alter table public.members drop constraint if exists members_name_key_key;
  alter table public.members add constraint members_wehr_name_key unique (wehr_id, name_key);

  alter table public.reports add column wehr_id uuid references public.wehren (id) on delete cascade;
  update public.reports set wehr_id = w;
  alter table public.reports alter column wehr_id set not null;
  alter table public.reports drop constraint if exists reports_photo_path_check;
  alter table public.reports add constraint reports_photo_path_check
    check (photo_path is null or photo_path ~ '^([a-z0-9][a-z0-9-]{1,29}/)?[0-9a-f-]{36}\.jpg$');

  alter table public.gw_config add column wehr_id uuid references public.wehren (id) on delete cascade;
  update public.gw_config set wehr_id = w;
  alter table public.gw_config drop column id;
  alter table public.gw_config add primary key (wehr_id);

  alter table public.gw_sessions add column wehr_id uuid references public.wehren (id) on delete cascade;
  update public.gw_sessions set wehr_id = w;
  alter table public.gw_sessions alter column wehr_id set not null;

  alter table public.push_subs add column wehr_id uuid references public.wehren (id) on delete cascade;
  update public.push_subs set wehr_id = w;
  alter table public.push_subs alter column wehr_id set not null;

  delete from public.member_failed;
  alter table public.member_failed add column wehr_id uuid not null references public.wehren (id) on delete cascade;
  delete from public.gw_failed;
  alter table public.gw_failed add column wehr_id uuid not null references public.wehren (id) on delete cascade;
end $$;

-- Alte Funktionen ohne Wehr entfernen.
drop function if exists public.member_register(text);
drop function if exists public.gw_set_pin(text);

-- Code einer Wehr in ihre ID umwandeln. Nur für den SQL Editor.
create or replace function public.wehr_von(p_code text) returns uuid
language plpgsql security definer stable set search_path = public as $$
declare w uuid;
begin
  select id into w from wehren where code = lower(btrim(p_code));
  if w is null then raise exception 'Keine Feuerwehr mit dem Code "%".', p_code; end if;
  return w;
end $$;
revoke execute on function public.wehr_von(text) from public, anon, authenticated;

-- Gemeinsame Einladung: ein Link für alle Wehren (…/?w=code). Der Name entscheidet dann, zu welcher Wehr das Gerät kommt.
-- Der Code entsteht hier zufällig und gehört nie ins Repository. Ansehen, im SQL Editor: select code from public.einladung;
create table if not exists public.einladung (
  code       text primary key check (code ~ '^einladung-[a-z0-9]{10,19}$'),
  created_at timestamptz not null default now()
);
alter table public.einladung enable row level security;
revoke all on public.einladung from anon, authenticated;
insert into public.einladung (code)
select 'einladung-' || left(replace(gen_random_uuid()::text, '-', ''), 10) where not exists (select 1 from public.einladung);

-- Was die App über eine Wehr wissen darf. Das ist öffentlich: Name, Wappen und Bereiche sieht jeder, der den Code kennt.
-- Bei der gemeinsamen Einladung steht nur fest, dass es sie gibt.
create or replace function public.wehr_info(p_code text) returns jsonb
language sql security definer stable set search_path = public as $$
  select jsonb_build_object('code', code, 'wehr', name, 'kurz', kurz, 'bereiche', bereiche, 'wappen', wappen)
  from wehren where code = lower(btrim(p_code))
  union all
  select jsonb_build_object('code', code, 'gemeinsam', true) from einladung where code = lower(btrim(p_code));
$$;

-- Beschreibung für den Startbildschirm (Web-App-Manifest) mit Name und Wappen der Wehr. p_app = Adresse der App.
create or replace function public.wehr_manifest(p_code text, p_app text) returns json
language sql security definer stable set search_path = public as $$
  select json_build_object(
    'id', p_app || '?w=' || code, 'start_url', p_app || '?w=' || code, 'scope', p_app,
    'name', titel, 'short_name', kurz, 'lang', 'de',
    'display', 'standalone', 'background_color', '#ffffff', 'theme_color', '#c8102e',
    'icons', json_build_array(
      json_build_object('src', o || '192.png', 'sizes', '192x192', 'type', 'image/png'),
      json_build_object('src', o || '512.png', 'sizes', '512x512', 'type', 'image/png'),
      json_build_object('src', o || 'maske.png', 'sizes', '512x512', 'type', 'image/png', 'purpose', 'maskable')))
  from (select code, 'Mängelmelder ' || name as titel, kurz, case when wappen is null then p_app || 'icons/neutral/' when wappen like 'https://%' then wappen || '/'
    else '/storage/v1/object/public/wappen/' || wappen || '/' end as o from wehren
    union all select code, 'Feuerwehr Mängelmelder', 'Mängelmelder', p_app || 'icons/neutral/' from einladung) w
  where code = lower(btrim(p_code)) and p_app ~ '^https?://[^?#]+/$';
$$;
revoke execute on function public.wehr_info(text), public.wehr_manifest(text, text) from public;
grant execute on function public.wehr_info(text), public.wehr_manifest(text, text) to anon, authenticated;

-- ---------- Erlaubte Namen ----------
-- Nur wer hier steht, kommt in die App. Die Namen gehören NUR in die Datenbank, nie in diese Datei
-- (das Repository ist öffentlich). Name eintragen, im SQL Editor:
--   insert into public.members (wehr_id, name) values (public.wehr_von('code'), 'Vorname Nachname');
-- Name entfernen (sperrt auch alle Handys dieser Person):
--   delete from public.members where wehr_id = public.wehr_von('code') and name_key = public.member_key('Vorname Nachname');

-- Vergleichsform: Groß/klein und überflüssige Leerzeichen spielen keine Rolle.
create or replace function public.member_key(p_name text) returns text
language sql immutable set search_path = '' as $$
  select lower(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')));
$$;

create table if not exists public.members (
  id         uuid primary key default gen_random_uuid(),
  wehr_id    uuid not null references public.wehren (id) on delete cascade,
  name       text not null check (char_length(btrim(name)) between 3 and 60),
  name_key   text generated always as (public.member_key(name)) stored,
  rolle      text not null default 'kamerad' check (rolle in ('kamerad', 'admin')),
  created_at timestamptz not null default now(),
  constraint members_wehr_name_key unique (wehr_id, name_key)
);
-- Ein Eintrag pro registriertem Gerät. Läuft nicht ab.
create table if not exists public.member_sessions (
  token      uuid primary key default gen_random_uuid(),
  member_id  uuid not null references public.members (id) on delete cascade,
  created_at timestamptz not null default now()
);
-- Ohne Wehr: falscher Name bei der gemeinsamen Einladung.
create table if not exists public.member_failed (
  at      timestamptz not null default now(),
  wehr_id uuid references public.wehren (id) on delete cascade
);
alter table public.member_failed alter column wehr_id drop not null;

alter table public.members         enable row level security;
alter table public.member_sessions enable row level security;
alter table public.member_failed   enable row level security;
revoke all on public.members, public.member_sessions, public.member_failed from anon, authenticated;

-- Registrieren: gibt Token, Namen und Wehr zurück, oder null, wenn Code oder Name nicht hinterlegt ist.
-- Mit der gemeinsamen Einladung sucht die Datenbank die Wehr über den Namen. Steht er in mehreren Wehren,
-- kommt nur eine Auswahl zurück, und die App registriert danach mit dem Code der gewählten Wehr.
-- Nach 30 Fehlversuchen in 15 Minuten ist das Registrieren für diese Wehr oder für die gemeinsame Einladung gesperrt.
create or replace function public.member_register(p_code text, p_name text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare w wehren; m members; t uuid; g boolean; n int;
begin
  select * into w from wehren where code = lower(btrim(p_code));
  g := w.id is null and exists (select 1 from einladung where code = lower(btrim(p_code)));
  if w.id is null and not g then return null; end if;
  if (select count(*) from member_failed where wehr_id is not distinct from w.id and at > now() - interval '15 minutes') >= 30 then
    raise exception 'Zu viele falsche Versuche. Bitte 15 Minuten warten.';
  end if;
  if g then
    select count(*) into n from members where name_key = member_key(p_name);
    if n > 1 then
      return (select jsonb_build_object('auswahl', jsonb_agg(jsonb_build_object('code', x.code, 'wehr', x.name) order by x.name, x.code))
        from members y join wehren x on x.id = y.wehr_id where y.name_key = member_key(p_name));
    end if;
    select * into m from members where name_key = member_key(p_name);
  else
    select * into m from members where wehr_id = w.id and name_key = member_key(p_name);
  end if;
  if m.id is null then
    insert into member_failed (wehr_id) values (w.id);
    return null;
  end if;
  delete from member_failed where at < now() - interval '1 day';
  insert into member_sessions (member_id) values (m.id) returning token into t;
  return (select wehr_info(code) from wehren where id = m.wehr_id)
    || jsonb_build_object('token', t, 'name', m.name, 'einladung', (select code from einladung limit 1));
end $$;

-- Zu welcher Wehr gehört das Gerät? null, wenn es nicht registriert ist.
-- Die App schickt das Token im Header x-member-token.
create or replace function public.member_wehr() returns uuid
language sql security definer stable set search_path = public as $$
  select m.wehr_id from member_sessions s join members m on m.id = s.member_id
  where s.token::text = nullif(current_setting('request.headers', true), '')::json ->> 'x-member-token';
$$;

create or replace function public.member_ok() returns boolean
language sql security definer stable set search_path = public as $$
  select member_wehr() is not null;
$$;

-- Angaben zur eigenen Wehr und die gemeinsame Einladung zum Weiterschicken, oder null, wenn das Gerät nicht registriert ist.
create or replace function public.member_info() returns jsonb
language sql security definer stable set search_path = public as $$
  select wehr_info(code) || jsonb_build_object('einladung', (select code from einladung limit 1)) from wehren where id = member_wehr();
$$;

revoke execute on function public.member_key(text), public.member_register(text, text), public.member_wehr(),
  public.member_ok(), public.member_info() from public, anon, authenticated;
grant execute on function public.member_register(text, text), public.member_wehr(),
  public.member_ok(), public.member_info() to anon, authenticated;

-- ---------- Meldungen ----------
create table if not exists public.reports (
  id            uuid primary key default gen_random_uuid(),
  wehr_id       uuid not null references public.wehren (id) on delete cascade,
  created_at    timestamptz not null default now(),
  bereich       text not null check (char_length(bereich) between 1 and 40),
  art           text not null check (art in ('defekt', 'beschädigt', 'fehlt')),
  dringlichkeit text not null default 'Bald' check (dringlichkeit in ('Kann warten', 'Bald', 'Sofort')),
  text          text not null check (char_length(text) between 3 and 1000),
  name          text check (name is null or char_length(name) <= 60),
  photo_path    text constraint reports_photo_path_check
                check (photo_path is null or photo_path ~ '^([a-z0-9][a-z0-9-]{1,29}/)?[0-9a-f-]{36}\.jpg$'),
  status        text not null default 'Gesendet'
                check (status in ('Gesendet', 'Gesehen', 'In Bearbeitung', 'Teile bestellt', 'Erledigt')),
  note          text check (note is null or char_length(note) <= 500),
  status_at     timestamptz,
  done_at       timestamptz,
  notified      boolean not null default false
);
-- Die Wehr setzt die Datenbank selbst. Die App darf diese Spalte nicht schreiben.
alter table public.reports alter column wehr_id set default public.member_wehr();
drop index if exists public.reports_created_idx;
create index if not exists reports_wehr_created_idx on public.reports (wehr_id, created_at desc);

alter table public.reports enable row level security;

-- Nur registrierte Kameraden dürfen lesen, und nur die Meldungen der eigenen Wehr.
drop policy if exists "alle lesen" on public.reports;
drop policy if exists "kameraden lesen" on public.reports;
create policy "kameraden lesen" on public.reports for select to anon, authenticated
  using (wehr_id = (select public.member_wehr()));

-- Nur registrierte Kameraden dürfen melden, nur für die eigene Wehr, mit Status "Gesendet" und Foto aus dem eigenen Ordner.
drop policy if exists "alle melden" on public.reports;
drop policy if exists "kameraden melden" on public.reports;
create policy "kameraden melden" on public.reports for insert to anon, authenticated
  with check (wehr_id = (select public.member_wehr())
    and (photo_path is null or split_part(photo_path, '/', 1) = (select public.member_info() ->> 'code'))
    and status = 'Gesendet' and note is null and status_at is null and done_at is null and notified = false);

-- Nur diese Spalten darf die App beim Melden setzen. Ändern und Löschen geht nur über die Gerätewart-Funktionen.
revoke insert, update, delete on public.reports from anon, authenticated;
grant select on public.reports to anon, authenticated;
-- Die Nummer (id) vergibt die App, damit eine nochmal gesendete Meldung nicht doppelt entsteht.
grant insert (id, bereich, art, dringlichkeit, text, name, photo_path) on public.reports to anon, authenticated;

-- ---------- Gerätewart ----------
create table if not exists public.gw_config (
  wehr_id  uuid primary key references public.wehren (id) on delete cascade,
  pin_hash text not null
);
create table if not exists public.gw_sessions (
  token      uuid primary key default gen_random_uuid(),
  wehr_id    uuid not null references public.wehren (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '180 days'
);
create table if not exists public.gw_failed (
  at      timestamptz not null default now(),
  wehr_id uuid not null references public.wehren (id) on delete cascade
);
create table if not exists public.push_subs (
  id         uuid primary key default gen_random_uuid(),
  wehr_id    uuid not null references public.wehren (id) on delete cascade,
  endpoint   text not null unique,
  sub        jsonb not null,
  created_at timestamptz not null default now()
);
-- Push gehört zur Anmeldung des Geräts: Wird der Name oder die Anmeldung gelöscht, ist auch das Push-Abo weg.
-- Leer = Abo von vor dieser Regel. Es läuft weiter, bis Push auf dem Gerät neu eingeschaltet wird.
alter table public.push_subs add column if not exists member_token uuid references public.member_sessions (token) on delete cascade;

alter table public.gw_config   enable row level security;
alter table public.gw_sessions enable row level security;
alter table public.gw_failed   enable row level security;
alter table public.push_subs   enable row level security;
revoke all on public.gw_config, public.gw_sessions, public.gw_failed, public.push_subs from anon, authenticated;

-- PIN einer Wehr setzen (nur im SQL Editor, nicht aus der App aufrufbar). Meldet alle Gerätewart-Geräte dieser Wehr ab.
create or replace function public.gw_set_pin(p_code text, p_pin text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare w uuid := wehr_von(p_code);
begin
  if p_pin is null or p_pin !~ '^[0-9]{4,12}$' then
    raise exception 'Die PIN muss 4 bis 12 Ziffern haben.';
  end if;
  insert into gw_config (wehr_id, pin_hash) values (w, crypt(p_pin, gen_salt('bf')))
  on conflict (wehr_id) do update set pin_hash = excluded.pin_hash;
  delete from gw_sessions where wehr_id = w;
end $$;

-- Neue Wehr freigeben (nur im SQL Editor): legt sie mit Code, Name und Gerätewart-PIN an.
create or replace function public.wehr_add(p_code text, p_name text, p_pin text) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into wehren (code, name) values (lower(btrim(p_code)), btrim(p_name));
  perform gw_set_pin(p_code, p_pin);
end $$;

-- Anmelden: gibt ein Token zurück, oder null bei falscher PIN. Es gilt die PIN der Wehr, bei der das Gerät registriert ist.
-- Nach 10 Fehlversuchen in 15 Minuten ist die Anmeldung für diese Wehr gesperrt.
create or replace function public.gw_login(p_pin text) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare w uuid := member_wehr(); h text; t uuid;
begin
  if w is null then raise exception 'Dieses Gerät ist nicht registriert.'; end if;
  if (select count(*) from gw_failed where wehr_id = w and at > now() - interval '15 minutes') >= 10 then
    raise exception 'Zu viele falsche Versuche. Bitte 15 Minuten warten.';
  end if;
  select pin_hash into h from gw_config where wehr_id = w;
  if h is null or p_pin is null or crypt(p_pin, h) <> h then
    insert into gw_failed (wehr_id) values (w);
    return null;
  end if;
  delete from gw_failed where at < now() - interval '1 day';
  delete from gw_sessions where expires_at < now();
  insert into gw_sessions (wehr_id) values (w) returning token into t;
  return t;
end $$;

-- Wehr einer gültigen Gerätewart-Anmeldung, sonst null. Das Gerät muss bei derselben Wehr registriert sein.
create or replace function public.gw_wehr(p_token uuid) returns uuid
language sql security definer stable set search_path = public as $$
  select wehr_id from gw_sessions where token = p_token and expires_at > now() and wehr_id = member_wehr();
$$;

create or replace function public.gw_check(p_token uuid) returns boolean
language sql security definer stable set search_path = public as $$
  select gw_wehr(p_token) is not null;
$$;

create or replace function public.gw_update(p_token uuid, p_id uuid, p_status text, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare w uuid := gw_wehr(p_token);
begin
  if w is null then raise exception 'Nicht angemeldet'; end if;
  update reports set
    status    = p_status,
    note      = nullif(btrim(coalesce(p_note, '')), ''),
    status_at = now(),
    done_at   = case when p_status = 'Erledigt' then coalesce(done_at, now()) else null end
  where id = p_id and wehr_id = w;
end $$;

create or replace function public.gw_delete(p_token uuid, p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare w uuid := gw_wehr(p_token);
begin
  if w is null then raise exception 'Nicht angemeldet'; end if;
  delete from reports where id = p_id and wehr_id = w;
end $$;

create or replace function public.gw_push_subscribe(p_token uuid, p_sub jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare w uuid := gw_wehr(p_token);
begin
  if w is null then raise exception 'Nicht angemeldet'; end if;
  if coalesce(p_sub->>'endpoint', '') !~ '^https://' then raise exception 'Ungültiges Push-Abo'; end if;
  insert into push_subs (wehr_id, endpoint, sub, member_token)
  values (w, p_sub->>'endpoint', p_sub, (current_setting('request.headers', true)::json ->> 'x-member-token')::uuid)
  on conflict (endpoint) do update set sub = excluded.sub, wehr_id = excluded.wehr_id, member_token = excluded.member_token;
end $$;

-- Code der Wehr, wenn dieses Gerät gerade als Gerätewart angemeldet ist (Header x-gw-token), sonst null.
create or replace function public.gw_code() returns text
language plpgsql security definer stable set search_path = public as $$
declare t text := nullif(current_setting('request.headers', true), '')::json ->> 'x-gw-token';
begin
  if t is null or t !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then return null; end if;
  return (select code from wehren where id = gw_wehr(t::uuid));
end $$;

-- Gehört dieses Foto zu einer Meldung der Wehr, bei der das Gerät gerade als Gerätewart angemeldet ist? Für die Regeln am Foto-Speicher.
create or replace function public.gw_foto(p_name text) returns boolean
language sql security definer stable set search_path = public as $$
  select exists (select 1 from reports r join wehren w on w.id = r.wehr_id where r.photo_path = p_name and w.code = gw_code());
$$;

-- Einstellungen der eigenen Wehr. p_wappen = neuer Ordner im Speicher "wappen". Bei p_wappen und p_name heißt null: nicht ändern.
drop function if exists public.gw_wehr_save(uuid, text, text[], text);
create or replace function public.gw_wehr_save(p_token uuid, p_kurz text, p_bereiche text[], p_wappen text, p_name text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare w uuid := gw_wehr(p_token); c text; b text[];
begin
  if w is null then raise exception 'Nicht angemeldet'; end if;
  select code into c from wehren where id = w;
  if char_length(btrim(coalesce(p_kurz, ''))) not between 2 and 15 then
    raise exception 'Der Name unter dem Symbol muss 2 bis 15 Zeichen haben.';
  end if;
  if p_name is not null and char_length(btrim(p_name)) not between 3 and 80 then
    raise exception 'Der Name der Feuerwehr muss 3 bis 80 Zeichen haben.';
  end if;
  select array_agg(x order by n) into b from (
    select btrim(x) x, min(n) n from unnest(p_bereiche) with ordinality u(x, n) where btrim(x) <> '' group by btrim(x)) s;
  if coalesce(cardinality(b), 0) not between 1 and 20 or exists (select 1 from unnest(b) x where char_length(x) > 40) then
    raise exception 'Bitte 1 bis 20 Fahrzeuge oder Bereiche angeben, jeweils höchstens 40 Zeichen.';
  end if;
  if p_wappen is not null and p_wappen !~ ('^' || c || '/[0-9a-f-]{36}$') then raise exception 'Ungültiges Wappen'; end if;
  update wehren set kurz = btrim(p_kurz), bereiche = b, wappen = coalesce(p_wappen, wappen), name = coalesce(btrim(p_name), name) where id = w;
  return wehr_info(c);
end $$;

-- Rechte: Funktionen sind sonst für alle aufrufbar.
revoke execute on function public.gw_foto(text) from public;
grant execute on function public.gw_foto(text) to anon, authenticated;
revoke execute on function public.gw_code(), public.gw_wehr_save(uuid, text, text[], text, text) from public;
grant execute on function public.gw_code(), public.gw_wehr_save(uuid, text, text[], text, text) to anon, authenticated;
revoke execute on function public.gw_set_pin(text, text), public.wehr_add(text, text, text), public.gw_wehr(uuid)
  from public, anon, authenticated;
revoke execute on function public.gw_login(text), public.gw_check(uuid), public.gw_update(uuid, uuid, text, text),
  public.gw_delete(uuid, uuid), public.gw_push_subscribe(uuid, jsonb) from public;
grant execute on function public.gw_login(text), public.gw_check(uuid), public.gw_update(uuid, uuid, text, text),
  public.gw_delete(uuid, uuid), public.gw_push_subscribe(uuid, jsonb) to anon, authenticated;

-- ---------- Fotos ----------
-- Öffentlicher Speicher, max. 3 MB pro Foto, nur JPEG. Die App verkleinert Fotos vorher.
-- Jede Wehr lädt nur in ihren eigenen Ordner hoch: code/uuid.jpg. Ältere Fotos von Helse liegen ohne Ordner.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fotos', 'fotos', true, 3145728, array['image/jpeg'])
on conflict (id) do nothing;

drop policy if exists "fotos hochladen" on storage.objects;
create policy "fotos hochladen" on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'fotos' and split_part(name, '/', 1) = (select public.member_info() ->> 'code')
    and split_part(name, '/', 2) ~ '^[0-9a-f-]{36}\.jpg$' and split_part(name, '/', 3) = '');

-- Der Gerätewart löscht mit einer Meldung auch ihr Foto. Zum Löschen braucht der Speicher beide Regeln.
drop policy if exists "fotos finden" on storage.objects;
create policy "fotos finden" on storage.objects for select to anon, authenticated
  using (bucket_id = 'fotos' and public.gw_foto(name));
drop policy if exists "fotos löschen" on storage.objects;
create policy "fotos löschen" on storage.objects for delete to anon, authenticated
  using (bucket_id = 'fotos' and public.gw_foto(name));

-- ---------- Wappen ----------
-- Öffentlicher Speicher, max. 1 MB pro Bild, nur PNG. Nur der angemeldete Gerätewart lädt hoch, nur in den Ordner seiner Wehr: code/uuid/192.png
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('wappen', 'wappen', true, 1048576, array['image/png'])
on conflict (id) do nothing;

drop policy if exists "wappen hochladen" on storage.objects;
create policy "wappen hochladen" on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'wappen' and split_part(name, '/', 1) = (select public.gw_code())
    and split_part(name, '/', 2) ~ '^[0-9a-f-]{36}$' and split_part(name, '/', 3) in ('192.png', '512.png', 'maske.png', 'apple.png')
    and split_part(name, '/', 4) = '');
