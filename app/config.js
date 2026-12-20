// Einstellungen der App. Nach dem Einrichten von Supabase hier die Werte eintragen
// (siehe README.md). Bleibt supabaseUrl leer, läuft die App im Demo-Modus.
export const CFG = {
  // Supabase: Project Settings > API
  supabaseUrl: 'https://tohosorqrntfsovlvvsj.supabase.co',
  supabaseAnonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRvaG9zb3Jxcm50ZnNvdmx2dnNqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc3ODgxNDIsImV4cCI6MjExMzM2NDE0Mn0.beosclF6DUyPb0X_nahpBZUJ-OzILi7AamU1CawEWhk',

  // Öffentlicher VAPID-Schlüssel für Push-Nachrichten (siehe README.md)
  vapidPublicKey: 'BKXhpxzK06Y4UhPEwQvsZwNfmExeVjl1514UnPl4za3DUkwxVG5qDu3v3ZG8jv967E-aGqoFlCZaI0swhd0HSv0',

  wehr: 'FF Helse',
  bereiche: ['HLF 10', 'MTW', 'Gerätehaus', 'Sonstiges'],
  arten: ['defekt', 'beschädigt', 'fehlt'],
  dringlichkeit: ['Kann warten', 'Bald', 'Sofort'],
  status: ['Gesendet', 'Gesehen', 'In Bearbeitung', 'Teile bestellt', 'Erledigt'],

  // Erledigte Meldungen werden nach so vielen Tagen ausgeblendet
  erledigtAusblendenNachTagen: 30,
};
