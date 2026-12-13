/* GET /api/views?path=/posts/etsy-seller-fees-2026  -> { path, views: N }
   GET /api/views                                    -> { total, views: { "/posts/...": N, ... } }

   Cumulative (all-time) pageviews per path, read from the same D1 events table that
   /api/track writes. Paths are normalized so /posts/x, /posts/x.html and /posts/x/
   are counted as one page. Read-only and public: it exposes only view totals.

   The public badge shows the computer count only (is_bot=1, automated visits and
   reads). The admin statistics screen shows people (is_bot=0) and computers
   (is_bot=1) side by side. */

const json = (data, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });

const normalizePath = (raw) => {
  let p = String(raw || '/').split('#')[0].split('?')[0];
  if (!p.startsWith('/')) p = '/' + p;
  p = p.replace(/\/index\.html?$/i, '/').replace(/\.html?$/i, '');
  if (p.length > 1) p = p.replace(/\/+$/, '');
  return p || '/';
};

const pathVariants = (p) =>
  p === '/' ? ['/', '/index.html'] : [p, `${p}.html`, `${p}/`, `${p}/index.html`];

export async function onRequestGet({ request, env }) {
  if (!env.DB) return json({ error: 'Analytics database is not configured.' }, 503);

  const requested = new URL(request.url).searchParams.get('path');

  if (requested) {
    const path = normalizePath(requested);
    const variants = pathVariants(path);
    const row = await env.DB
      .prepare(
        `SELECT COUNT(*) AS views FROM analytics_events
         WHERE event_type='pageview' AND is_bot=1 AND path IN (${variants.map(() => '?').join(',')})`
      )
      .bind(...variants)
      .first();
    return json({ path, views: Number(row?.views) || 0 });
  }

  const { results } = await env.DB
    .prepare(
      `SELECT path, COUNT(*) AS views FROM analytics_events
       WHERE event_type='pageview' AND is_bot=1 GROUP BY path`
    )
    .all();

  const views = {};
  let total = 0;
  for (const row of results || []) {
    const key = normalizePath(row.path);
    const n = Number(row.views) || 0;
    views[key] = (views[key] || 0) + n;
    total += n;
  }
  return json({ total, views });
}
