// Einstellungen der App.
// Diese Datei wird später öffentlich: keine PIN, keine geheimen Schlüssel, keine Namen.
const CFG = {
  // Supabase: Project URL und öffentlicher Schlüssel (publishable oder anon). Leer = Testbetrieb mit Beispieldaten.
  // Nie den geheimen Schlüssel eintragen (secret oder service_role).
  supabaseUrl: 'https://tohosorqrntfsovlvvsj.supabase.co',
  supabaseKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRvaG9zb3Jxcm50ZnNvdmx2dnNqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc3ODgxNDIsImV4cCI6MjExMzM2NDE0Mn0.beosclF6DUyPb0X_nahpBZUJ-OzILi7AamU1CawEWhk',

  bereiche: ['HLF 10', 'MZF', 'Fahrzeughalle', 'Werkstatt'],
  intervalle: ['einmalig', 'wöchentlich', 'monatlich', 'alle 3 Monate', 'halbjährlich', 'jährlich'],
};
