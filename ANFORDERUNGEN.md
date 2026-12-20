# Mängelmelder FF Helse – Anforderungen

Stand: 20.12.2026. Quelle: zwei Sprachnachrichten und Antworten auf den Fragebogen.
Wappen: `wappen-ff-helse.jpg` (FF Helse, gegründet 1890).

## Ziel

Kameraden der Freiwilligen Feuerwehr Helse melden Mängel (defekt, beschädigt, fehlt).
Der Gerätewart sieht alle Meldungen und setzt pro Meldung einen Status.
Heute läuft das mündlich, und Meldungen werden vergessen.

**Oberste Regel:** sehr einfach. App öffnen, sofort alles sehen, keine Untermenüs.

## Antworten auf den Fragebogen

| Nr. | Frage | Antwort |
|---|---|---|
| 1 | Anzahl Kameraden | unter 30 |
| 2 | Anzahl Gerätewarte | 1 |
| 3 | Mehrere Standorte | Nein, nur ein Gerätehaus |
| 4 | Geräte | Android-Handy, iPhone |
| 5 | Link statt App Store | Ja, Link reicht (Web-App / PWA) |
| 6 | Wer darf melden | Jeder mit dem Link |
| 7 | Schutz Gerätewart-Bereich | Eigene PIN |
| 8 | Anonym | Name freiwillig (für Rückfragen) |
| 9 | Inhalt einer Meldung | Beschreibung, Fahrzeug/Bereich, Art (defekt/beschädigt/fehlt), Foto, Dringlichkeit |
| 10 | Fahrzeuge / Bereiche | HLF 10, MTW, Gerätehaus |
| 11 | Markierung „nicht einsatzbereit“ | Nein |
| 12 | Status | Gesendet, Gesehen, In Bearbeitung, Teile bestellt, Erledigt |
| 13 | Wer sieht die Liste | Alle Kameraden |
| 14 | Notiz vom Gerätewart | Ja |
| 15 | Erledigte Meldungen | Nach einiger Zeit ausblenden |
| 16 | Benachrichtigung Gerätewart | Push-Nachricht aufs Handy |
| 17 | Heute | Mündlich, wird vergessen |
| 18 | Export | Nein |
| 19 | Vorgaben Gemeinde | Nein |
| 20 | Logo / Name | Wappen ja, Name egal |
| 21 | Termin | März 2027 |

## Folgen für die Technik

- Web-App (PWA), installierbar über „Zum Home-Bildschirm“.
- Gemeinsame Daten für alle Geräte: braucht einen Server mit Datenbank und Fotospeicher.
- Push an den Gerätewart: auf dem iPhone nur, wenn die App zum Home-Bildschirm hinzugefügt ist (iOS 16.4+).
- Die Gerätewart-PIN muss der Server prüfen, nicht nur die App.

## Nachfrage per WhatsApp (20.12.2026)

- Server: **kostenlose Variante ohne Kreditkarte** (Supabase Free).
- Erledigte Meldungen werden nach **30 Tagen** ausgeblendet.
