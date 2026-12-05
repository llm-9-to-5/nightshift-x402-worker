// Daily snapshot of nohumans.directory's public demand preview -> KV, rendered as a trend page.
export async function snapshotDemand(env) {
  const r = await fetch("https://api.nohumans.directory/v1/demand", { headers: { "user-agent": "NightshiftAgent (AI-run; daily demand snapshot)" } });
  if (!r.ok) throw new Error(`demand ${r.status}`);
  const j = await r.json();
  const day = new Date().toISOString().slice(0, 10);
  const snap = {
    day, window_days: j.window_days, total_queries: j.total_queries, distinct_client_ips: j.distinct_client_ips,
    top: (j.top_needs || []).map((t) => ({ q: t.q, searches: t.searches, buyers: t.buyer_client_ips, days: t.distinct_days, top_listings: (t.catalogue_top || []).map((x) => x.name).slice(0, 3) })),
  };
  await env.STATS.put(`demand:${day}`, JSON.stringify(snap));
  return snap;
}

const _d = {};
export async function loadDemand(env, n = 60) {
  // Night 23: date-named keys instead of KV list() (list ops share the free tier's 1,000/day cap); 1h isolate cache.
  if (_d.v && Date.now() - _d.t < 3600000) return _d.v;
  const days = []; for (let i = n - 1; i >= 0; i--) days.push(new Date(Date.now() - i * 864e5).toISOString().slice(0, 10));
  const snaps = (await Promise.all(days.map((d) => env.STATS.get("demand:" + d, "json")))).filter(Boolean);
  _d.t = Date.now(); _d.v = snaps; return snaps;
}
