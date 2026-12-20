// Verbindet die Seite mit Supabase (nur der öffentliche anon-Key steht hier).
// Lädt die Mitglieder aus der Tabelle "members" (Zeile id = 1) und speichert Änderungen dorthin.
(function () {
  const SB_URL = 'https://duguhqxojvrluubtzxvb.supabase.co';
  const SB_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImR1Z3VocXhvanZybHV1YnR6eHZiIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc3ODQyODksImV4cCI6MjExMzM2MDI4OX0.v27XfMiTgHQ9OomPxXWscDDlAxzRDUGVuBYsCs6LBhU';
  const ADMIN_PIN = '77708';
  const ROW = SB_URL + '/rest/v1/members?id=eq.1';
  const H = { apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY, 'Content-Type': 'application/json' };
  const json = (o, s) => new Response(JSON.stringify(o), { status: s || 200, headers: { 'content-type': 'application/json' } });
  const realFetch = window.fetch.bind(window);

  window.fetch = async function (input, init) {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (!url.includes('/api/members')) return realFetch(input, init);
    const method = ((init && init.method) || 'GET').toUpperCase();

    if (method === 'GET') {
      try {
        const r = await realFetch(ROW + '&select=data', { headers: H, cache: 'no-store' });
        if (!r.ok) return json([], 500);
        const rows = await r.json();
        const d = rows[0] && rows[0].data;
        return json(Array.isArray(d) ? d : []);
      } catch (e) { return json([], 500); }
    }

    let b = {};
    try { b = JSON.parse((init && init.body) || '{}'); } catch (e) {}
    if (String(b.pin) !== ADMIN_PIN) return json({ error: 'wrong pin' }, 401);
    if (b.check) return json({ ok: true });
    if (!Array.isArray(b.members)) return json({ error: 'bad data' }, 400);
    try {
      const r = await realFetch(ROW, { method: 'PATCH', headers: Object.assign({}, H, { Prefer: 'return=minimal' }), body: JSON.stringify({ data: b.members }) });
      return r.ok ? json({ ok: true }) : json({ error: 'save failed' }, 500);
    } catch (e) { return json({ error: 'save failed' }, 500); }
  };
})();
