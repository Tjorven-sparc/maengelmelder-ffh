# Feuerwehr Mängelmelder

Web-App (PWA) für Feuerwehren: Kameraden melden Mängel, der Gerätewart setzt den Status.
Anforderungen: [ANFORDERUNGEN.md](ANFORDERUNGEN.md)

## Aufbau

| Ordner / Datei | Inhalt |
|---|---|
| `app/` | Die App (HTML, CSS, JavaScript). Wird so wie sie ist ins Internet gestellt. |
| `app/config.js` | Einstellungen: Supabase-Zugang, Push-Schlüssel, Status. |
| `supabase/schema.sql` | Datenbank, Sicherheitsregeln, Gerätewart-PIN, Foto-Speicher. |
| `supabase/sicherung.sql` | Funktion für die tägliche Sicherung. Nur lesen, nur mit Schlüssel. |
| `supabase/functions/notify/` | Server-Funktion für Push-Nachrichten an den Gerätewart. |
| `.github/workflows/` | Veröffentlichen auf GitHub Pages und Supabase wach halten. |

Technik: kein Build-Schritt. Supabase (kostenlos) für Datenbank, Fotos und Push. GitHub Pages (kostenlos) für die Webseite.

## Lokal testen (Demo-Modus)

Ohne Eintrag in `app/config.js` läuft die App im Demo-Modus mit Beispieldaten. Code im Demo: `musterdorf` oder `neudorf`, Name: `Max König`, Gerätewart-PIN im Demo: `123456`.

```powershell
python -m http.server 5173 --bind 127.0.0.1 --directory app
```

Dann im Browser `http://localhost:5173` öffnen.

## Einrichtung (einmalig)

### 1. Supabase-Projekt anlegen

1. Auf https://supabase.com ein kostenloses Konto anlegen.
2. „New project“ anlegen. Region: **Central EU (Frankfurt)**. Das Datenbank-Passwort gut aufheben.

### 2. Datenbank einrichten

1. Im Projekt links **SQL Editor** öffnen.
2. Den kompletten Inhalt von `supabase/schema.sql` einfügen und **Run** klicken.
3. Eine Feuerwehr freigeben, wieder im SQL Editor: Code (Kleinbuchstaben, Ziffern, Bindestrich), Name und Gerätewart-PIN (4 bis 12 Ziffern):
   ```sql
   select public.wehr_add('code', 'Name der Feuerwehr', 'HIER-DIE-PIN');
   ```
   Die PIN später ändern. Dabei werden alle Gerätewart-Geräte dieser Wehr abgemeldet:
   ```sql
   select public.gw_set_pin('code', 'NEUE-PIN');
   ```

4. Erlaubte Namen eintragen. Nur diese Personen kommen in die App, auch der Gerätewart muss dabei sein:
   ```sql
   insert into public.members (wehr_id, name) values (public.wehr_von('code'), 'Vorname Nachname');
   ```
   Name entfernen (sperrt auch alle Handys dieser Person und beendet dort Push):
   ```sql
   delete from public.members where wehr_id = public.wehr_von('code') and name_key = public.member_key('Vorname Nachname');
   ```
   Die Namen **nie** in eine Datei im Repository schreiben, es ist öffentlich.
5. Einladungslink an die Kameraden schicken. Es gibt **einen Link für alle Wehren**, der Name entscheidet, zu welcher Wehr das Gerät kommt. Der Code entsteht zufällig in der Datenbank und gehört nicht ins Repository. Ansehen mit `select code from public.einladung;`, der Link ist die Adresse der App mit `?w=` und diesem Code. Steht ein Name in mehreren Wehren, fragt die App einmal nach. Links mit dem Code einer einzelnen Wehr (`?w=code`) gehen weiter. Registrierte verschicken den gemeinsamen Link mit dem Knopf **Einladungslink verschicken** unten in der App.

### 3. Zugangsdaten in die App eintragen

1. In Supabase: **Project Settings > API** (bzw. „Data API“ und „API Keys“).
2. `Project URL` und den `anon` / `publishable` Key kopieren.
3. In `app/config.js` bei `supabaseUrl` und `supabaseAnonKey` eintragen.

Der anon-Key ist öffentlich und darf in der App stehen. Den `service_role`-Key **nie** in die App schreiben.

### 4. Push-Nachrichten einrichten

1. Schlüsselpaar erzeugen:
   ```powershell
   npx web-push generate-vapid-keys
   ```
2. Den **Public Key** in `app/config.js` bei `vapidPublicKey` eintragen.
3. In Supabase: **Edge Functions > Secrets** drei Einträge anlegen:
   - `VAPID_PUBLIC_KEY` = Public Key
   - `VAPID_PRIVATE_KEY` = Private Key (geheim, nirgends sonst speichern)
   - `VAPID_SUBJECT` = `mailto:` + eine E-Mail-Adresse der Wehr
4. Funktion hochladen. Entweder in Supabase unter **Edge Functions > Deploy a new function > Via Editor**, Name `notify`, Inhalt von `supabase/functions/notify/index.ts` einfügen. Oder mit der Kommandozeile:
   ```powershell
   npx supabase login
   ```
   ```powershell
   npx supabase functions deploy notify --project-ref PROJEKT-ID
   ```

### 5. Auf GitHub veröffentlichen

1. Neues **öffentliches** Repository auf GitHub anlegen und diesen Ordner hochladen.
2. **Settings > Pages > Source: GitHub Actions** wählen.
3. **Settings > Secrets and variables > Actions > Variables** zwei Variablen anlegen:
   `SUPABASE_URL` und `SUPABASE_ANON_KEY` (gleiche Werte wie in `config.js`).
4. Nach jedem Push auf `main` ist die App unter `https://BENUTZER.github.io/REPO/` erreichbar.

Der Ablauf „Supabase wach halten“ fragt 3-mal am Tag die Datenbank ab. Ohne ihn pausiert Supabase das kostenlose Projekt nach 7 Tagen ohne Nutzung.

### 6. Gerätewart-Handy einrichten

1. Link öffnen, über „Zum Home-Bildschirm“ als App ablegen (beim iPhone Pflicht für Push).
2. App vom Home-Bildschirm öffnen, unten auf **Gerätewart** tippen, PIN eingeben.
3. Oben **Push einschalten** tippen und erlauben.
4. Test: Von einem anderen Handy einen Mangel melden. Die Push-Nachricht muss ankommen.
5. Oben **Einstellungen** tippen: Wappen, Name der Feuerwehr, Name unter dem Symbol und Fahrzeuge der eigenen Wehr festlegen.

## Sicherheit

- Jede Feuerwehr sieht und ändert nur ihre eigenen Meldungen. Das prüft die Datenbank.
- Melden und Lesen geht nur auf Geräten, auf denen ein hinterlegter Name registriert wurde. Das prüft die Datenbank. Die Namensliste ist aus der App nicht lesbar.
- Der Name ist kein Passwort: Wer den Link und einen hinterlegten Namen kennt, kommt hinein.
- Status ändern, Notizen und Löschen nur mit Gerätewart-Anmeldung.
- Die PIN prüft die Datenbank, nicht das Handy. Anmelden geht nur auf einem registrierten Gerät. Nach 10 falschen Versuchen in 15 Minuten ist die Anmeldung für diese Wehr gesperrt.
- Eine Anmeldung gilt 180 Tage pro Gerät. Neue PIN setzen meldet alle Geräte ab.
- Fotos liegen in einem öffentlichen Speicher. Wer den genauen Link eines Fotos hat, kann es sehen.

## Bekannte Grenzen

- Löscht der Gerätewart eine Meldung, wird auch ihr Foto gelöscht. Bei 1 GB kostenlosem Speicher und ca. 200 KB pro Foto reicht das für etwa 5000 Fotos.
- Kostenloses Supabase: max. 500 MB Datenbank, 1 GB Dateien. Für unter 30 Personen mehr als genug.
