-- Mängelmelder FF Helse – Datenbank
-- Einmal komplett im Supabase SQL Editor ausführen (siehe README.md).
-- Danach die PIN setzen:  select public.gw_set_pin('DEINE-PIN');   (6 bis 12 Ziffern)

create extension if not exists pgcrypto with schema extensions;

-- ---------- Erlaubte Namen ----------
-- Nur wer hier steht, kommt in die App. Die Namen gehören NUR in die Datenbank, nie in diese Datei
-- (das Repository ist öffentlich). Name eintragen, im SQL Editor:
--   insert into public.members (name) values ('Vorname Nachname');
-- Name entfernen (sperrt auch alle Handys dieser Person):
--   delete from public.members where name_key = public.member_key('Vorname Nachname');

-- Vergleichsform: Groß/klein und überflüssige Leerzeichen spielen keine Rolle.
create or replace function public.member_key(p_name text) returns text
language sql immutable set search_path = '' as $$
  select lower(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')));
$$;

create table if not exists public.members (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (char_length(btrim(name)) between 3 and 60),
  name_key   text generated always as (public.member_key(name)) stored unique,
  rolle      text not null default 'kamerad' check (rolle in ('kamerad', 'admin')),
  created_at timestamptz not null default now()
);
-- Ein Eintrag pro registriertem Gerät. Läuft nicht ab.
create table if not exists public.member_sessions (
  token      uuid primary key default gen_random_uuid(),
  member_id  uuid not null references public.members (id) on delete cascade,
  created_at timestamptz not null default now()
);
create table if not exists public.member_failed (at timestamptz not null default now());

alter table public.members         enable row level security;
alter table public.member_sessions enable row level security;
alter table public.member_failed   enable row level security;
revoke all on public.members, public.member_sessions, public.member_failed from anon, authenticated;

-- Registrieren: gibt Token und Namen zurück, oder null, wenn der Name nicht hinterlegt ist.
-- Nach 30 Fehlversuchen in 15 Minuten ist das Registrieren gesperrt.
create or replace function public.member_register(p_name text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m members; t uuid;
begin
  if (select count(*) from member_failed where at > now() - interval '15 minutes') >= 30 then
    raise exception 'Zu viele falsche Versuche. Bitte 15 Minuten warten.';
  end if;
  select * into m from members where name_key = member_key(p_name);
  if m.id is null then
    insert into member_failed default values;
    return null;
  end if;
  delete from member_failed where at < now() - interval '1 day';
  insert into member_sessions (member_id) values (m.id) returning token into t;
  return jsonb_build_object('token', t, 'name', m.name);
end $$;

-- Ist die Anfrage von einem registrierten Gerät? Die App schickt das Token im Header x-member-token.
create or replace function public.member_ok() returns boolean
language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from member_sessions
    where token::text = nullif(current_setting('request.headers', true), '')::json ->> 'x-member-token'
  );
$$;

revoke execute on function public.member_key(text), public.member_register(text), public.member_ok() from public, anon, authenticated;
grant execute on function public.member_register(text), public.member_ok() to anon, authenticated;

-- ---------- Meldungen ----------
create table if not exists public.reports (
  id            uuid primary key default gen_random_uuid(),
  created_at    timestamptz not null default now(),
  bereich       text not null check (char_length(bereich) between 1 and 40),
  art           text not null check (art in ('defekt', 'beschädigt', 'fehlt')),
  dringlichkeit text not null default 'Bald' check (dringlichkeit in ('Kann warten', 'Bald', 'Sofort')),
  text          text not null check (char_length(text) between 3 and 1000),
  name          text check (name is null or char_length(name) <= 60),
  photo_path    text check (photo_path is null or photo_path ~ '^[0-9a-f-]{36}\.jpg$'),
  status        text not null default 'Gesendet'
                check (status in ('Gesendet', 'Gesehen', 'In Bearbeitung', 'Teile bestellt', 'Erledigt')),
  note          text check (note is null or char_length(note) <= 500),
  status_at     timestamptz,
  done_at       timestamptz,
  notified      boolean not null default false
);
create index if not exists reports_created_idx on public.reports (created_at desc);

alter table public.reports enable row level security;

-- Nur registrierte Kameraden dürfen die Liste lesen.
drop policy if exists "alle lesen" on public.reports;
drop policy if exists "kameraden lesen" on public.reports;
create policy "kameraden lesen" on public.reports for select to anon, authenticated using ((select public.member_ok()));

-- Nur registrierte Kameraden dürfen melden, und nur neue Meldungen mit Status "Gesendet".
drop policy if exists "alle melden" on public.reports;
drop policy if exists "kameraden melden" on public.reports;
create policy "kameraden melden" on public.reports for insert to anon, authenticated
  with check ((select public.member_ok()) and status = 'Gesendet' and note is null and status_at is null and done_at is null and notified = false);

-- Nur diese Spalten darf die App beim Melden setzen. Ändern und Löschen geht nur über die Gerätewart-Funktionen.
revoke insert, update, delete on public.reports from anon, authenticated;
grant select on public.reports to anon, authenticated;
grant insert (bereich, art, dringlichkeit, text, name, photo_path) on public.reports to anon, authenticated;

-- ---------- Gerätewart ----------
create table if not exists public.gw_config (
  id       int primary key default 1 check (id = 1),
  pin_hash text not null
);
create table if not exists public.gw_sessions (
  token      uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '180 days'
);
create table if not exists public.gw_failed (at timestamptz not null default now());
create table if not exists public.push_subs (
  id         uuid primary key default gen_random_uuid(),
  endpoint   text not null unique,
  sub        jsonb not null,
  created_at timestamptz not null default now()
);

alter table public.gw_config   enable row level security;
alter table public.gw_sessions enable row level security;
alter table public.gw_failed   enable row level security;
alter table public.push_subs   enable row level security;
revoke all on public.gw_config, public.gw_sessions, public.gw_failed, public.push_subs from anon, authenticated;

-- PIN setzen (nur im SQL Editor, nicht aus der App aufrufbar). Meldet alle Geräte ab.
create or replace function public.gw_set_pin(p_pin text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  if p_pin !~ '^[0-9]{6,12}$' then
    raise exception 'Die PIN muss 6 bis 12 Ziffern haben.';
  end if;
  insert into gw_config (id, pin_hash) values (1, crypt(p_pin, gen_salt('bf')))
  on conflict (id) do update set pin_hash = excluded.pin_hash;
  delete from gw_sessions;
end $$;

-- Anmelden: gibt ein Token zurück, oder null bei falscher PIN.
-- Nach 10 Fehlversuchen in 15 Minuten ist die Anmeldung gesperrt.
create or replace function public.gw_login(p_pin text) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare h text; t uuid;
begin
  if (select count(*) from gw_failed where at > now() - interval '15 minutes') >= 10 then
    raise exception 'Zu viele falsche Versuche. Bitte 15 Minuten warten.';
  end if;
  select pin_hash into h from gw_config where id = 1;
  if h is null or p_pin is null or crypt(p_pin, h) <> h then
    insert into gw_failed default values;
    return null;
  end if;
  delete from gw_failed where at < now() - interval '1 day';
  delete from gw_sessions where expires_at < now();
  insert into gw_sessions default values returning token into t;
  return t;
end $$;

create or replace function public.gw_check(p_token uuid) returns boolean
language sql security definer stable set search_path = public as $$
  select exists (select 1 from gw_sessions where token = p_token and expires_at > now());
$$;

create or replace function public.gw_update(p_token uuid, p_id uuid, p_status text, p_note text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not gw_check(p_token) then raise exception 'Nicht angemeldet'; end if;
  update reports set
    status    = p_status,
    note      = nullif(btrim(coalesce(p_note, '')), ''),
    status_at = now(),
    done_at   = case when p_status = 'Erledigt' then coalesce(done_at, now()) else null end
  where id = p_id;
end $$;

create or replace function public.gw_delete(p_token uuid, p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not gw_check(p_token) then raise exception 'Nicht angemeldet'; end if;
  delete from reports where id = p_id;
end $$;

create or replace function public.gw_push_subscribe(p_token uuid, p_sub jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not gw_check(p_token) then raise exception 'Nicht angemeldet'; end if;
  if coalesce(p_sub->>'endpoint', '') !~ '^https://' then raise exception 'Ungültiges Push-Abo'; end if;
  insert into push_subs (endpoint, sub) values (p_sub->>'endpoint', p_sub)
  on conflict (endpoint) do update set sub = excluded.sub;
end $$;

-- Rechte: Funktionen sind sonst für alle aufrufbar.
revoke execute on function public.gw_set_pin(text) from public, anon, authenticated;
revoke execute on function public.gw_login(text), public.gw_check(uuid), public.gw_update(uuid, uuid, text, text),
  public.gw_delete(uuid, uuid), public.gw_push_subscribe(uuid, jsonb) from public;
grant execute on function public.gw_login(text), public.gw_check(uuid), public.gw_update(uuid, uuid, text, text),
  public.gw_delete(uuid, uuid), public.gw_push_subscribe(uuid, jsonb) to anon, authenticated;

-- ---------- Fotos ----------
-- Öffentlicher Ordner, max. 3 MB pro Foto, nur JPEG. Die App verkleinert Fotos vorher.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fotos', 'fotos', true, 3145728, array['image/jpeg'])
on conflict (id) do nothing;

drop policy if exists "fotos hochladen" on storage.objects;
create policy "fotos hochladen" on storage.objects for insert to anon, authenticated
  with check ((select public.member_ok()) and bucket_id = 'fotos' and name ~ '^[0-9a-f-]{36}\.jpg$');
