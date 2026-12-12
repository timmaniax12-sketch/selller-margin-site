const json = (data, status=200) => Response.json(data, { status, headers:{'Cache-Control':'no-store'} });
export async function onRequestGet({ request, env }) {
  if (!env.DB) return json({ error:'D1 데이터베이스가 연결되지 않았습니다.' },503);
  if (!env.ANALYTICS_ADMIN_TOKEN) return json({ error:'ANALYTICS_ADMIN_TOKEN 환경변수가 설정되지 않았습니다.' },503);
  const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i,'').trim();
  const adminToken = String(env.ANALYTICS_ADMIN_TOKEN).trim();
  if (token.length < 20 || token !== adminToken) {
    return json({ error:'관리자 키가 올바르지 않습니다. Cloudflare 환경변수 ANALYTICS_ADMIN_TOKEN 값을 입력하세요.' },401);
  }
  const url = new URL(request.url);
  const days = Math.max(1,Math.min(90,Number(url.searchParams.get('days'))||30));
  const since = new Date(Date.now()-days*86400000).toISOString();
  const q = async (sql,...args) => (await env.DB.prepare(sql).bind(...args).all()).results || [];
  const [totals, allTime, daily, topPages, searches, categories, devices, countries, regions, engagement, categoryBehavior, clickTargets, sources, calculatorUsage] = await Promise.all([
    q(`SELECT COUNT(*) pageviews, COUNT(DISTINCT visitor_id) visitors, COUNT(DISTINCT session_id) sessions FROM analytics_events WHERE event_type='pageview' AND created_at>=?`,since),
    q(`SELECT COUNT(*) pageviews, COUNT(DISTINCT visitor_id) visitors FROM analytics_events WHERE event_type='pageview'`),
    q(`SELECT substr(created_at,1,10) day, COUNT(*) pageviews, COUNT(DISTINCT visitor_id) visitors FROM analytics_events WHERE event_type='pageview' AND created_at>=? GROUP BY day ORDER BY day`,since),
    q(`SELECT path, MAX(title) title, COUNT(*) views, COUNT(DISTINCT visitor_id) visitors, MAX(category) category FROM analytics_events WHERE event_type='pageview' AND created_at>=? GROUP BY path ORDER BY views DESC LIMIT 10`,since),
    q(`SELECT query, COUNT(*) searches FROM analytics_events WHERE event_type='search' AND query<>'' AND created_at>=? GROUP BY query ORDER BY searches DESC LIMIT 20`,since),
    q(`SELECT category, COUNT(*) views FROM analytics_events WHERE event_type='pageview' AND category<>'' AND created_at>=? GROUP BY category ORDER BY views DESC`,since),
    q(`SELECT device, COUNT(*) views FROM analytics_events WHERE event_type='pageview' AND created_at>=? GROUP BY device`,since),
    q(`SELECT country, COUNT(DISTINCT visitor_id) visitors FROM analytics_events WHERE event_type='pageview' AND created_at>=? GROUP BY country ORDER BY visitors DESC LIMIT 10`,since),
    q(`SELECT country, region, COUNT(DISTINCT visitor_id) visitors FROM analytics_events WHERE event_type='pageview' AND region<>'' AND created_at>=? GROUP BY country,region ORDER BY visitors DESC LIMIT 15`,since),
    q(`SELECT COUNT(*) heartbeats, SUM(duration_seconds) active_seconds FROM analytics_events WHERE event_type='heartbeat' AND created_at>=?`,since),
    q(`SELECT category, SUM(CASE WHEN event_type='pageview' THEN 1 ELSE 0 END) views, SUM(CASE WHEN event_type='click' THEN 1 ELSE 0 END) clicks, SUM(CASE WHEN event_type='heartbeat' THEN duration_seconds ELSE 0 END) active_seconds FROM analytics_events WHERE created_at>=? AND category<>'' GROUP BY category`,since),
    q(`SELECT target, COUNT(*) clicks, MAX(category) category FROM analytics_events WHERE event_type='click' AND target<>'' AND created_at>=? GROUP BY target ORDER BY clicks DESC LIMIT 20`,since),
    q(`SELECT CASE WHEN referrer_host IS NULL OR referrer_host='' THEN '직접 방문' WHEN lower(referrer_host) LIKE '%google.%' THEN 'Google' WHEN lower(referrer_host) LIKE '%bing.%' THEN 'Bing' WHEN lower(referrer_host) LIKE '%duckduckgo.%' THEN 'DuckDuckGo' WHEN lower(referrer_host) LIKE '%yahoo.%' THEN 'Yahoo' WHEN lower(referrer_host) LIKE '%naver.%' THEN 'Naver' WHEN lower(referrer_host) LIKE '%chatgpt.%' OR lower(referrer_host) LIKE '%openai.%' THEN 'ChatGPT' WHEN lower(referrer_host) LIKE '%perplexity%' THEN 'Perplexity' WHEN lower(referrer_host) LIKE '%pinterest.%' THEN 'Pinterest' WHEN lower(referrer_host) LIKE '%facebook.%' THEN 'Facebook' WHEN lower(referrer_host) LIKE '%reddit.%' THEN 'Reddit' WHEN lower(referrer_host) LIKE '%x.com' OR lower(referrer_host) LIKE '%twitter.%' THEN 'X (Twitter)' ELSE referrer_host END source, COUNT(*) visits FROM analytics_events WHERE event_type='pageview' AND created_at>=? GROUP BY source ORDER BY visits DESC LIMIT 20`,since),
    q(`SELECT target, COUNT(*) uses FROM analytics_events WHERE event_type='calculator' AND created_at>=? GROUP BY target ORDER BY uses DESC LIMIT 15`,since)
  ]);
  const today = new Date().toISOString().slice(0,10);
  const yesterday = new Date(Date.now()-86400000).toISOString().slice(0,10);
  const todayRow = daily.find(x=>x.day===today) || {pageviews:0,visitors:0};
  const yesterdayRow = daily.find(x=>x.day===yesterday) || {pageviews:0,visitors:0};
  const active = await q(`SELECT COUNT(DISTINCT visitor_id) active FROM analytics_events WHERE created_at>=?`,new Date(Date.now()-5*60000).toISOString());
  const recommendations = [];
  const fallbackCategory = categoryBehavior.slice().sort((a,b)=>(b.clicks+b.views*0.25+b.active_seconds/60)-(a.clicks+a.views*0.25+a.active_seconds/60))[0]?.category || 'Calculators';
  for (const s of searches.slice(0,5)) {
    const related = categoryBehavior.slice().sort((a,b)=>(b.clicks+b.views*0.25+b.active_seconds/60)-(a.clicks+a.views*0.25+a.active_seconds/60))[0];
    recommendations.push({ title:`Readers searching “${s.query}” — a dedicated walkthrough guide`, category:related?.category||fallbackCategory, reason:`사이트 내부 검색 ${s.searches}회. 클릭·활성 체류시간이 높은 ${related?.category||fallbackCategory} 분야와 연결해 단계별 절차·조건·체크리스트를 보완하세요.` });
  }
  for (const c of categoryBehavior.slice().sort((a,b)=>(b.active_seconds+b.clicks*30)-(a.active_seconds+a.clicks*30)).slice(0,3)) {
    const avg = c.views ? Math.round(c.active_seconds/c.views) : 0;
    if (!recommendations.some(r=>r.category===c.category)) recommendations.push({ title:`${c.category} — step-by-step comparison and checklist content`, category:c.category, reason:`조회 ${c.views}회, 클릭 ${c.clicks}회, 측정된 활성 체류시간 ${Math.round(c.active_seconds/60)}분(페이지 조회당 약 ${avg}초). 관심이 확인된 주제를 더 깊게 다루는 후속 글을 검토하세요.` });
  }
  const activeSeconds = Number(engagement[0]?.active_seconds||0);
  const avgActiveSeconds = Number(totals[0]?.pageviews||0) ? Math.round(activeSeconds/Number(totals[0].pageviews)) : 0;
  return json({ days, totals:totals[0]||{}, allTime:allTime[0]||{}, sources, avgActiveSeconds, calculatorUsage, today:todayRow, yesterday:yesterdayRow, activeVisitors:active[0]?.active||0, daily, topPages, searches, categories, devices, countries, regions, engagement:engagement[0]||{}, categoryBehavior, clickTargets, recommendations:recommendations.slice(0,8) });
}
