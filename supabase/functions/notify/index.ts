// Edge Function "notify": schickt bei einer neuen Meldung eine Push-Nachricht an den Gerätewart derselben Wehr.
// Die App ruft sie nach dem Melden mit der ID auf. Jede Meldung löst höchstens eine Nachricht aus,
// und nur in den ersten 2 Minuten nach dem Anlegen.
// Benötigte Secrets: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (z. B. mailto:adresse@beispiel.de)
import webpush from 'npm:web-push@3.6.7';
import { createClient } from 'npm:@supabase/supabase-js@2.49.4';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);

  let id = '';
  try { id = String((await req.json()).id ?? ''); } catch { /* leer */ }
  if (!/^[0-9a-f-]{36}$/.test(id)) return json({ error: 'id fehlt' }, 400);

  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

  // Meldung "beanspruchen": nur wenn neu und noch nicht gemeldet.
  const { data: r, error } = await sb.from('reports')
    .update({ notified: true })
    .eq('id', id).eq('notified', false)
    .gt('created_at', new Date(Date.now() - 120_000).toISOString())
    .select('wehr_id, bereich, art, dringlichkeit, text')
    .maybeSingle();
  if (error) return json({ error: error.message }, 500);
  if (!r) return json({ sent: 0 });

  webpush.setVapidDetails(
    Deno.env.get('VAPID_SUBJECT')!,
    Deno.env.get('VAPID_PUBLIC_KEY')!,
    Deno.env.get('VAPID_PRIVATE_KEY')!,
  );

  const { data: subs } = await sb.from('push_subs').select('id, sub').eq('wehr_id', r.wehr_id);
  const payload = JSON.stringify({
    title: `${r.dringlichkeit === 'Sofort' ? 'SOFORT: ' : ''}${r.bereich} – ${r.art}`,
    body: String(r.text).slice(0, 140),
    tag: id,
    url: './',
  });

  let sent = 0;
  for (const s of subs ?? []) {
    try {
      await webpush.sendNotification(s.sub, payload, { TTL: 60 * 60 * 24 });
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await sb.from('push_subs').delete().eq('id', s.id); // Abo abgelaufen
    }
  }
  return json({ sent });
});
