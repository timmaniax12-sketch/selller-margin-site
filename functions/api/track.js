const allowedTypes = new Set(['pageview','click','search','heartbeat','calculator']);
const clean = (v, max=300) => String(v ?? '').replace(/[<>]/g, '').slice(0,max);
export async function onRequestPost({ request, env }) {
  if (!env.DB) return Response.json({ ok:false, error:'Analytics database is not configured.' }, { status:503 });
  const origin = request.headers.get('Origin');
  const requestOrigin = new URL(request.url).origin;
  if (origin && origin !== requestOrigin) return Response.json({ ok:false }, { status:403 });
  let data;
  try { data = await request.json(); } catch { return Response.json({ ok:false }, { status:400 }); }
  const items = Array.isArray(data.events) ? data.events.slice(0,20) : [data];
  const statements = [];
  for (const e of items) {
    if (!allowedTypes.has(e.type)) continue;
    const path = clean(e.path || '/', 500);
    if (!path.startsWith('/') || path.startsWith('/admin')) continue;
    const visitor = clean(e.visitorId, 80);
    const session = clean(e.sessionId, 80);
    if (!/^[a-zA-Z0-9_-]{12,80}$/.test(visitor) || !/^[a-zA-Z0-9_-]{12,80}$/.test(session)) continue;
    const duration = Math.max(0, Math.min(60, Number(e.durationSeconds) || 0));
    statements.push(env.DB.prepare(`INSERT INTO analytics_events
      (event_type,path,title,category,query,target,referrer_host,device,country,region,visitor_id,session_id,duration_seconds)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(
        e.type, path, clean(e.title,250), clean(e.category,80), clean(e.query,160), clean(e.target,300),
        clean(e.referrerHost,120), e.device === 'mobile' ? 'mobile' : 'desktop',
        clean(request.cf?.country || 'unknown',8), clean(request.cf?.region || '',80), visitor, session, duration
      ));
  }
  if (statements.length) await env.DB.batch(statements);
  return Response.json({ ok:true, saved:statements.length }, { headers:{'Cache-Control':'no-store'} });
}
