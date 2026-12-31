-- Tägliche Sicherung – holt der PC des Admins einmal am Tag ab
-- Komplett im Supabase SQL Editor ausführen. Kann mehrfach laufen, ändert keine vorhandenen Daten.
--
-- Der Zugang geht nur mit einem langen Zufallsschlüssel. Er liegt nur auf dem PC des Admins und gehört nie ins Repository.
-- Hier steht nur sein SHA-256-Wert. Setzen, nur im SQL Editor:
--   insert into public.sicherung_schluessel (hash) values ('…') on conflict (id) do update set hash = excluded.hash;
-- Zugang sperren: delete from public.sicherung_schluessel;
--
-- Nicht enthalten: Anmeldungen der Geräte, Push-Abos und PINs. Nach einem Zurückspielen meldet sich jeder
-- einmal neu mit seinem Namen an, und die PINs werden neu gesetzt.
create table if not exists public.sicherung_schluessel (
  id   boolean primary key default true check (id), -- höchstens eine Zeile
  hash text not null check (hash ~ '^[0-9a-f]{64}$')
);
alter table public.sicherung_schluessel enable row level security;
revoke all on public.sicherung_schluessel from anon, authenticated;

create or replace function public.sicherung(p_schluessel text) returns jsonb
language plpgsql security definer stable set search_path = '' as $$
declare t text; zeilen jsonb; alles jsonb := '{}';
begin
  if p_schluessel is null or not exists (
    select 1 from public.sicherung_schluessel
    where hash = encode(pg_catalog.sha256(convert_to(p_schluessel, 'UTF8')), 'hex')
  ) then
    raise exception 'Kein Zugang' using errcode = '42501';
  end if;
  foreach t in array array['wehren', 'einladung', 'members', 'reports', 'eintraege', 'pruefungen'] loop
    continue when to_regclass('public.' || t) is null; -- ohne Wartungsplaner fehlen die letzten beiden
    execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]'') from public.%I x', t) into zeilen;
    alles := alles || jsonb_build_object(t, zeilen);
  end loop;
  select coalesce(jsonb_agg(bucket_id || '/' || name order by bucket_id, name), '[]') into zeilen
  from storage.objects where bucket_id in ('fotos', 'wappen');
  return alles || jsonb_build_object('dateien', zeilen, 'stand', now());
end $$;
revoke execute on function public.sicherung(text) from public;
grant execute on function public.sicherung(text) to anon, authenticated;
