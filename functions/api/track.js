import { botReason } from '../_shared/human-visitors.js';

const allowedTypes = new Set(['pageview','click','search','heartbeat','calculator']);
const clean = (v, max=300) => String(v ?? '').replace(/[<>]/g, '').slice(0,max);

/* Canonical path, so /posts/x, /posts/x.html, /posts/x/ and /posts/x/index.html
   all land on one key and the cumulative view count cannot split across variants. */
const normalizePath = (raw) => {
  let p = String(raw || '/').split('#')[0].split('?')[0];
  if (!p.startsWith('/')) p = '/' + p;
  p = p.replace(/\/index\.html?$/i, '/').replace(/\.html?$/i, '');
  if (p.length > 1) p = p.replace(/\/+$/, '');
  return p || '/';
};
const pathVariants = (p) =>
  p === '/' ? ['/', '/index.html'] : [p, `${p}.html`, `${p}/`, `${p}/index.html`];

export async function onRequestPost({ request, env }) {
  if (!env.DB) return Response.json({ ok:false, error:'Analytics database is not configured.' }, { status:503 });
  const origin = request.headers.get('Origin');
  const requestOrigin = new URL(request.url).origin;
  if (origin && origin !== requestOrigin) return Response.json({ ok:false }, { status:403 });

  /* People (is_bot=0) and automated traffic (is_bot=1) are both stored. The admin
     statistics screen shows the two side by side; the public view badge reads the
     computer count only. */
  const isBot = botReason(request) ? 1 : 0;

  let data;
  try { data = await request.json(); } catch { return Response.json({ ok:false }, { status:400 }); }
  const items = Array.isArray(data.events) ? data.events.slice(0,20) : [data];
  const statements = [];
  let viewPath = null;
  for (const e of items) {
    if (!allowedTypes.has(e.type)) continue;
    const path = normalizePath(clean(e.path || '/', 500));
    if (!path.startsWith('/') || path.startsWith('/admin')) continue;
    const visitor = clean(e.visitorId, 80);
    const session = clean(e.sessionId, 80);
    if (!/^[a-zA-Z0-9_-]{12,80}$/.test(visitor) || !/^[a-zA-Z0-9_-]{12,80}$/.test(session)) continue;
    const duration = Math.max(0, Math.min(60, Number(e.durationSeconds) || 0));
    if (e.type === 'pageview') viewPath = path;
    statements.push(env.DB.prepare(`INSERT INTO analytics_events
      (event_type,path,title,category,query,target,referrer_host,device,country,region,visitor_id,session_id,duration_seconds,is_bot)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(
        e.type, path, clean(e.title,250), clean(e.category,80), clean(e.query,160), clean(e.target,300),
        clean(e.referrerHost,120), e.device === 'mobile' ? 'mobile' : 'desktop',
        clean(request.cf?.country || 'unknown',8), clean(request.cf?.region || '',80), visitor, session, duration, isBot
      ));
  }
  if (statements.length) await env.DB.batch(statements);
  const response = { ok:true, saved:statements.length };

  /* The saved pageview is already in D1, so its cumulative count can go straight back
     to the article page and the badge shows the number including this visit.
     The badge counts computer views only (is_bot=1), same as GET /api/views. */
  if (viewPath) {
    try {
      const variants = pathVariants(viewPath);
      const row = await env.DB
        .prepare(`SELECT COUNT(*) AS views FROM analytics_events
                  WHERE event_type='pageview' AND is_bot=1 AND path IN (${variants.map(() => '?').join(',')})`)
        .bind(...variants)
        .first();
      response.path = viewPath;
      response.views = Number(row?.views) || 0;
    } catch {}
  }
  return Response.json(response, { headers:{'Cache-Control':'no-store'} });
}
