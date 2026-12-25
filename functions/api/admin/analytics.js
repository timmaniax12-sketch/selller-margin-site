const json = (data, status=200) => Response.json(data, { status, headers:{'Cache-Control':'no-store'} });
const num = (v) => Number(v || 0);

/* ── Range definitions ───────────────────────────────────────────────────────
   1d  : last 24 hours, 24 hourly points
   7d  : last 7 days, 7 daily points
   30d : last 30 days, 30 daily points
   6m  : last 26 weeks, 26 weekly points
   Every boundary is computed in Korea Standard Time (UTC+9). */
const RANGE_DEFS = {
  '1d':  { days:1,   unit:'hour', count:24, label:'하루' },
  '7d':  { days:7,   unit:'day',  count:7,  label:'일주일' },
  '30d': { days:30,  unit:'day',  count:30, label:'한달' },
  '6m':  { days:182, unit:'week', count:26, label:'6개월' }
};

const KST_MS = 9 * 3600 * 1000;
const pad2 = (n) => String(n).padStart(2, '0');
const kst = (ms) => new Date(ms + KST_MS);           // UTC getters = KST values
const kstDay = (ms) => {
  const d = kst(ms);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
};

function buildBuckets(range) {
  const def = RANGE_DEFS[range];
  const now = Date.now();
  const today = kst(now);
  const todayStart = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()) - KST_MS;
  const buckets = [];

  if (def.unit === 'hour') {
    const hourStart = todayStart + today.getUTCHours() * 3600000;
    for (let i = def.count - 1; i >= 0; i--) {
      const from = hourStart - i * 3600000;
      const b = kst(from);
      buckets.push({
        key: `${b.getUTCFullYear()}-${pad2(b.getUTCMonth() + 1)}-${pad2(b.getUTCDate())}T${pad2(b.getUTCHours())}`,
        from,
        to: from + 3600000,
        label: `${pad2(b.getUTCHours())}시`,
        detail: `${b.getUTCMonth() + 1}월 ${b.getUTCDate()}일 ${pad2(b.getUTCHours())}시~${pad2((b.getUTCHours() + 1) % 24)}시`
      });
    }
    return { def, buckets, keyExpr: "strftime('%Y-%m-%dT%H', created_at, '+9 hours')" };
  }

  if (def.unit === 'day') {
    const weekdays = '일월화수목금토';
    for (let i = def.count - 1; i >= 0; i--) {
      const from = todayStart - i * 86400000;
      const b = kst(from);
      buckets.push({
        key: `${b.getUTCFullYear()}-${pad2(b.getUTCMonth() + 1)}-${pad2(b.getUTCDate())}`,
        from,
        to: from + 86400000,
        label: `${b.getUTCMonth() + 1}/${b.getUTCDate()}`,
        detail: `${b.getUTCFullYear()}년 ${b.getUTCMonth() + 1}월 ${b.getUTCDate()}일 (${weekdays[new Date(from + KST_MS).getUTCDay()]})`
      });
    }
    return { def, buckets, keyExpr: "strftime('%Y-%m-%d', created_at, '+9 hours')" };
  }

  /* week: cut 26 weeks into 7-day groups so the last group reaches today. */
  const first = todayStart - (def.count * 7 - 1) * 86400000;
  for (let i = 0; i < def.count; i++) {
    const from = first + i * 7 * 86400000;
    const to = from + 7 * 86400000;
    const a = kst(from), z = kst(to - 86400000);
    buckets.push({
      key: `${a.getUTCFullYear()}-${pad2(a.getUTCMonth() + 1)}-${pad2(a.getUTCDate())}`,
      from,
      to,
      label: `${a.getUTCMonth() + 1}/${a.getUTCDate()}`,
      detail: `${a.getUTCMonth() + 1}.${a.getUTCDate()} ~ ${z.getUTCMonth() + 1}.${z.getUTCDate()}`
    });
  }
  return { def, buckets, keyExpr: "strftime('%Y-%m-%d', created_at, '+9 hours')" };
}

function resolveRange(rangeParam, daysParam) {
  const key = String(rangeParam || '').toLowerCase();
  if (RANGE_DEFS[key]) return key;
  const n = Number(daysParam);
  if (Number.isFinite(n) && n > 0) {
    if (n <= 1) return '1d';
    if (n <= 7) return '7d';
    if (n <= 30) return '30d';
  }
  return '7d';
}

/* One row carries both counts, so people (is_bot=0) and computers (is_bot=1)
   are read in a single pass. */
const splitRow = (row, { sessions = false } = {}) => ({
  human: {
    pageviews: num(row?.h_pageviews),
    visitors: num(row?.h_visitors),
    ...(sessions ? { sessions: num(row?.h_sessions) } : {})
  },
  bot: {
    pageviews: num(row?.b_pageviews),
    visitors: num(row?.b_visitors),
    ...(sessions ? { sessions: num(row?.b_sessions) } : {})
  }
});

export async function onRequestGet({ request, env }) {
  if (!env.DB) return json({ error:'Analytics database is not configured.' },503);
  if (!env.ANALYTICS_ADMIN_TOKEN) return json({ error:'ANALYTICS_ADMIN_TOKEN is not set.' },503);
  const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i,'').trim();
  const adminToken = String(env.ANALYTICS_ADMIN_TOKEN).trim();
  if (token.length < 20 || token !== adminToken) {
    return json({ error:'관리자 키가 올바르지 않습니다. Cloudflare 환경변수 ANALYTICS_ADMIN_TOKEN 값을 입력하세요.' },401);
  }

  const url = new URL(request.url);
  const range = resolveRange(url.searchParams.get('range'), url.searchParams.get('days'));
  const { def, buckets, keyExpr } = buildBuckets(range);
  const days = def.days;
  const since = new Date(buckets[0].from).toISOString();
  const nowK = kst(Date.now());
  /* 오늘·어제는 선택 기간(range)과 무관하게 KST 00:00~23:59:59 경계로 따로 셉니다.
     (range=1d '최근 24시간' 구간에서 어제 하루가 일부만 잡히던 오차를 막습니다.) */
  const todayStartMs = Date.UTC(nowK.getUTCFullYear(), nowK.getUTCMonth(), nowK.getUTCDate()) - KST_MS;
  const todaySince = new Date(todayStartMs).toISOString();
  const yesterdaySince = new Date(todayStartMs - 86400000).toISOString();
  const tomorrowSince = new Date(todayStartMs + 86400000).toISOString();
  /* 자기 사이트를 거쳐 다시 연 페이지(내부 이동)를 유입 경로에서 구분하기 위한 호스트 */
  const selfHost = new URL(request.url).hostname.toLowerCase().replace(/^www\./, '');
  const q = async (sql,...args) => (await env.DB.prepare(sql).bind(...args).all()).results || [];

  /* track.js stores people (is_bot=0) and automated traffic (is_bot=1) alike, so
     every figure below is aggregated for both and shown side by side. */
  const [rangeTotals, allTime, daily, topPages, searches, categories, devices, countries, regions, engagement, categoryBehavior, clickTargets, sources, calculatorUsage, trendRows, visitRows, active, dayTotals] = await Promise.all([
    q(`SELECT
         SUM(CASE is_bot WHEN 0 THEN 1 ELSE 0 END) h_pageviews,
         COUNT(DISTINCT CASE WHEN is_bot=0 THEN visitor_id END) h_visitors,
         COUNT(DISTINCT CASE WHEN is_bot=0 THEN session_id END) h_sessions,
         SUM(CASE is_bot WHEN 1 THEN 1 ELSE 0 END) b_pageviews,
         COUNT(DISTINCT CASE WHEN is_bot=1 THEN visitor_id END) b_visitors,
         COUNT(DISTINCT CASE WHEN is_bot=1 THEN session_id END) b_sessions
       FROM analytics_events WHERE event_type='pageview' AND created_at>=?`,since),
    q(`SELECT
         SUM(CASE is_bot WHEN 0 THEN 1 ELSE 0 END) h_pageviews,
         COUNT(DISTINCT CASE WHEN is_bot=0 THEN visitor_id END) h_visitors,
         SUM(CASE is_bot WHEN 1 THEN 1 ELSE 0 END) b_pageviews,
         COUNT(DISTINCT CASE WHEN is_bot=1 THEN visitor_id END) b_visitors
       FROM analytics_events WHERE event_type='pageview'`),
    q(`SELECT strftime('%Y-%m-%d', created_at, '+9 hours') day,
         SUM(CASE is_bot WHEN 0 THEN 1 ELSE 0 END) h_pageviews,
         COUNT(DISTINCT CASE WHEN is_bot=0 THEN visitor_id END) h_visitors,
         SUM(CASE is_bot WHEN 1 THEN 1 ELSE 0 END) b_pageviews,
         COUNT(DISTINCT CASE WHEN is_bot=1 THEN visitor_id END) b_visitors
       FROM analytics_events WHERE event_type='pageview' AND created_at>=? GROUP BY day ORDER BY day`,since),
    /* Top guides: path variants (/posts/x, /posts/x.html, /posts/x/, /posts/x/index.html)
       collapse into one row. Human and computer views are counted separately. */
    q(`SELECT COALESCE(NULLIF(CASE
         WHEN path IS NULL OR path='' OR path='/' OR path='/index.html' THEN '/'
         WHEN path LIKE '%/index.html' THEN rtrim(substr(path,1,length(path)-11),'/')
         WHEN path LIKE '%.html' THEN rtrim(substr(path,1,length(path)-5),'/')
         ELSE rtrim(path,'/')
       END,''),'/') path, MAX(title) title,
         COUNT(*) views,
         SUM(CASE is_bot WHEN 0 THEN 1 ELSE 0 END) human_views,
         SUM(CASE is_bot WHEN 1 THEN 1 ELSE 0 END) bot_views,
         COUNT(DISTINCT CASE WHEN is_bot=0 THEN visitor_id END) human_visitors,
         COUNT(DISTINCT CASE WHEN is_bot=1 THEN visitor_id END) bot_visitors,
         COUNT(DISTINCT visitor_id) visitors, MAX(category) category
       FROM analytics_events WHERE event_type='pageview' AND created_at>=? GROUP BY 1 ORDER BY views DESC LIMIT 10`,since),
    q(`SELECT query, COUNT(*) searches FROM analytics_events WHERE event_type='search' AND is_bot=0 AND query<>'' AND created_at>=? GROUP BY query ORDER BY searches DESC LIMIT 20`,since),
    q(`SELECT category, COUNT(*) views FROM analytics_events WHERE event_type='pageview' AND is_bot=0 AND category<>'' AND created_at>=? GROUP BY category ORDER BY views DESC`,since),
    q(`SELECT device, COUNT(*) views FROM analytics_events WHERE event_type='pageview' AND is_bot=0 AND created_at>=? GROUP BY device`,since),
    q(`SELECT country, COUNT(DISTINCT visitor_id) visitors FROM analytics_events WHERE event_type='pageview' AND is_bot=0 AND created_at>=? GROUP BY country ORDER BY visitors DESC LIMIT 10`,since),
    q(`SELECT country, region, COUNT(DISTINCT visitor_id) visitors FROM analytics_events WHERE event_type='pageview' AND is_bot=0 AND region<>'' AND created_at>=? GROUP BY country,region ORDER BY visitors DESC LIMIT 15`,since),
    q(`SELECT COUNT(*) heartbeats, SUM(duration_seconds) active_seconds FROM analytics_events WHERE event_type='heartbeat' AND is_bot=0 AND created_at>=?`,since),
    q(`SELECT category, SUM(CASE WHEN event_type='pageview' THEN 1 ELSE 0 END) views, SUM(CASE WHEN event_type='click' THEN 1 ELSE 0 END) clicks, SUM(CASE WHEN event_type='heartbeat' THEN duration_seconds ELSE 0 END) active_seconds FROM analytics_events WHERE is_bot=0 AND created_at>=? AND category<>'' GROUP BY category`,since),
    q(`SELECT target, COUNT(*) clicks, MAX(category) category FROM analytics_events WHERE event_type='click' AND is_bot=0 AND target<>'' AND created_at>=? GROUP BY target ORDER BY clicks DESC LIMIT 20`,since),
    /* 유입 경로 = 세션(방문)의 첫 페이지 조회 기준. 같은 사이트 안 이동은 '내부 이동'으로 묶습니다. */
    q(`SELECT CASE WHEN referrer_host IS NULL OR referrer_host='' THEN '직접 방문' WHEN replace(lower(referrer_host),'www.','') = ? THEN '내부 이동' WHEN lower(referrer_host) LIKE '%google.%' THEN 'Google' WHEN lower(referrer_host) LIKE '%bing.%' THEN 'Bing' WHEN lower(referrer_host) LIKE '%duckduckgo.%' THEN 'DuckDuckGo' WHEN lower(referrer_host) LIKE '%yahoo.%' THEN 'Yahoo' WHEN lower(referrer_host) LIKE '%naver.%' THEN 'Naver' WHEN lower(referrer_host) LIKE '%chatgpt.%' OR lower(referrer_host) LIKE '%openai.%' THEN 'ChatGPT' WHEN lower(referrer_host) LIKE '%perplexity%' THEN 'Perplexity' WHEN lower(referrer_host) LIKE '%pinterest.%' THEN 'Pinterest' WHEN lower(referrer_host) LIKE '%facebook.%' THEN 'Facebook' WHEN lower(referrer_host) LIKE '%reddit.%' THEN 'Reddit' WHEN lower(referrer_host) LIKE '%x.com' OR lower(referrer_host) LIKE '%twitter.%' THEN 'X (Twitter)' ELSE referrer_host END source, COUNT(*) visits FROM (SELECT referrer_host, ROW_NUMBER() OVER (PARTITION BY session_id ORDER BY created_at, id) rn FROM analytics_events WHERE event_type='pageview' AND is_bot=0 AND created_at>=?) e WHERE rn=1 GROUP BY source ORDER BY visits DESC LIMIT 20`,selfHost,since),
    q(`SELECT target, COUNT(*) uses FROM analytics_events WHERE event_type='calculator' AND is_bot=0 AND created_at>=? GROUP BY target ORDER BY uses DESC LIMIT 15`,since),
    /* Four chart lines: guide views (people) · calculator uses (people) · visitors (people) · computer views (all pages) */
    q(`SELECT ${keyExpr} AS k,
         SUM(CASE WHEN is_bot=0 AND event_type='pageview' AND path LIKE '/posts/%' THEN 1 ELSE 0 END) blog_human,
         SUM(CASE WHEN is_bot=1 AND event_type='pageview' AND path LIKE '/posts/%' THEN 1 ELSE 0 END) blog_bot,
         SUM(CASE WHEN is_bot=0 AND event_type='calculator' THEN 1 ELSE 0 END) calc_human,
         SUM(CASE WHEN is_bot=1 AND event_type='pageview' THEN 1 ELSE 0 END) bot_pageviews
       FROM analytics_events
       WHERE created_at>=? AND (event_type='calculator' OR event_type='pageview')
       GROUP BY k`,since),
    q(`SELECT ${keyExpr} AS k,
         SUM(CASE is_bot WHEN 0 THEN 1 ELSE 0 END) h_pageviews,
         COUNT(DISTINCT CASE WHEN is_bot=0 THEN visitor_id END) h_visitors,
         SUM(CASE is_bot WHEN 1 THEN 1 ELSE 0 END) b_pageviews,
         COUNT(DISTINCT CASE WHEN is_bot=1 THEN visitor_id END) b_visitors
       FROM analytics_events WHERE event_type='pageview' AND created_at>=? GROUP BY k`,since),
    q(`SELECT COUNT(DISTINCT visitor_id) active FROM analytics_events WHERE is_bot=0 AND created_at>=?`,new Date(Date.now()-5*60000).toISOString()),
    /* 오늘·어제 하루 합계 — KST 자정 경계(00:00~다음 00:00)로 따로 셉니다. */
    q(`SELECT strftime('%Y-%m-%d', created_at, '+9 hours') day,
         SUM(CASE is_bot WHEN 0 THEN 1 ELSE 0 END) h_pageviews,
         COUNT(DISTINCT CASE WHEN is_bot=0 THEN visitor_id END) h_visitors,
         SUM(CASE is_bot WHEN 1 THEN 1 ELSE 0 END) b_pageviews,
         COUNT(DISTINCT CASE WHEN is_bot=1 THEN visitor_id END) b_visitors
       FROM analytics_events
       WHERE event_type='pageview' AND created_at>=? AND created_at<?
       GROUP BY day`, yesterdaySince, tomorrowSince)
  ]);

  /* ── Weekly visitors for the 6m range ────────────────────────────────────
     Adding seven daily unique counts would count the same person twice, so each
     week bucket counts unique visitors directly in SQLite. 1d/7d/30d stay as-is. */
  const weekBase = Math.floor(buckets[0].from / 1000);
  const weekVisitors = def.unit === 'week'
    ? await q(`SELECT CAST((strftime('%s', created_at) - ?) / 604800 AS INTEGER) wb,
         COUNT(DISTINCT CASE WHEN is_bot=0 THEN visitor_id END) h_visitors,
         COUNT(DISTINCT CASE WHEN is_bot=1 THEN visitor_id END) b_visitors
       FROM analytics_events
       WHERE event_type='pageview' AND created_at>=? AND is_bot IN (0,1)
       GROUP BY wb`, weekBase, since)
    : [];

  /* ── Chart time series: build the buckets first, then fill D1 aggregates. ─── */
  const points = buckets.map((b) => ({
    key: b.key, label: b.label, detail: b.detail,
    from: new Date(b.from).toISOString(), to: new Date(b.to).toISOString(),
    blogViews: 0, blogBotViews: 0, calculatorUses: 0, botViews: 0,
    visitors: 0, visitorsBot: 0, pageviews: 0, pageviewsBot: 0
  }));
  const indexOf = new Map(buckets.map((b, i) => [b.key, i]));
  const bucketIndex = (k) => {
    if (def.unit === 'week') {
      const ms = Date.parse(`${k}T00:00:00+09:00`);
      const i = Math.floor((ms - buckets[0].from) / (7 * 86400000));
      return i >= 0 && i < buckets.length ? i : -1;
    }
    return indexOf.has(k) ? indexOf.get(k) : -1;
  };
  for (const row of trendRows) {
    const i = bucketIndex(row.k);
    if (i < 0) continue;
    points[i].blogViews += num(row.blog_human);
    points[i].blogBotViews += num(row.blog_bot);
    points[i].calculatorUses += num(row.calc_human);
    points[i].botViews += num(row.bot_pageviews);
  }
  for (const row of visitRows) {
    const i = bucketIndex(row.k);
    if (i < 0) continue;
    points[i].pageviews += num(row.h_pageviews);
    points[i].visitors += num(row.h_visitors);
    points[i].pageviewsBot += num(row.b_pageviews);
    points[i].visitorsBot += num(row.b_visitors);
  }
  /* Weekly totals add daily uniques, so overwrite them with true per-week uniques. */
  for (const row of weekVisitors) {
    const i = Number(row.wb);
    if (!Number.isInteger(i) || i < 0 || i >= points.length) continue;
    points[i].visitors = num(row.h_visitors);
    points[i].visitorsBot = num(row.b_visitors);
  }

  const blogViews = points.reduce((s, p) => s + p.blogViews, 0);
  const blogBotViews = points.reduce((s, p) => s + p.blogBotViews, 0);
  const calculatorUses = points.reduce((s, p) => s + p.calculatorUses, 0);
  const botPageviews = points.reduce((s, p) => s + p.botViews, 0);
  const rangeSplit = splitRow(rangeTotals[0], { sessions: true });
  const trend = {
    range,
    label: def.label,
    unit: def.unit,
    days,
    from: points[0].from,
    to: points[points.length - 1].to,
    points,
    totals: {
      blogViews,
      blogBotViews,
      blogViewsBot: blogBotViews,
      calculatorUses,
      botViews: botPageviews,
      pageviews: rangeSplit.human.pageviews,
      visitors: rangeSplit.human.visitors,
      sessions: rangeSplit.human.sessions,
      averageBlogViews: Math.round(blogViews / points.length),
      averageCalculatorUses: Math.round(calculatorUses / points.length)
    }
  };

  const today = kstDay(Date.now());
  const yesterday = kstDay(Date.now() - 86400000);
  const splitOfDay = (row, day) => ({ day, ...splitRow(row) });
  /* today / yesterday 는 기간과 무관한 KST 하루 경계 집계(dayTotals)에서 가져옵니다. */
  const todayRow = splitOfDay(dayTotals.find(x=>x.day===today), today);
  const yesterdayRow = splitOfDay(dayTotals.find(x=>x.day===yesterday), yesterday);

  const fallbackCategory = categoryBehavior.slice().sort((a,b)=>(b.clicks+b.views*0.25+b.active_seconds/60)-(a.clicks+a.views*0.25+a.active_seconds/60))[0]?.category || 'Calculators';
  const recommendations = [];
  for (const s of searches.slice(0,5)) {
    const related = categoryBehavior.slice().sort((a,b)=>(b.clicks+b.views*0.25+b.active_seconds/60)-(a.clicks+a.views*0.25+a.active_seconds/60))[0];
    recommendations.push({ title:`Readers searching “${s.query}” — a dedicated walkthrough guide`, category:related?.category||fallbackCategory, reason:`사이트 내부 검색 ${s.searches}회. 클릭·활성 체류시간이 높은 ${related?.category||fallbackCategory} 분야와 연결해 단계별 절차·조건·체크리스트를 보완하세요.` });
  }
  for (const c of categoryBehavior.slice().sort((a,b)=>(b.active_seconds+b.clicks*30)-(a.active_seconds+a.clicks*30)).slice(0,3)) {
    const avg = c.views ? Math.round(c.active_seconds/c.views) : 0;
    if (!recommendations.some(r=>r.category===c.category)) recommendations.push({ title:`${c.category} — step-by-step comparison and checklist content`, category:c.category, reason:`조회 ${c.views}회, 클릭 ${c.clicks}회, 측정된 활성 체류시간 ${Math.round(c.active_seconds/60)}분(페이지 조회당 약 ${avg}초). 관심이 확인된 주제를 더 깊게 다루는 후속 글을 검토하세요.` });
  }
  const activeSeconds = Number(engagement[0]?.active_seconds||0);
  const avgActiveSeconds = rangeSplit.human.pageviews ? Math.round(activeSeconds/rangeSplit.human.pageviews) : 0;

  const totals = {
    ...rangeSplit,
    human: { ...rangeSplit.human, blogViews },
    bot: { ...rangeSplit.bot, blogViews: blogBotViews }
  };
  const allTimeSplit = splitRow(allTime[0]);

  return json({
    days, range, rangeLabel:def.label, trend,
    totals,
    allTime: allTimeSplit,
    today: todayRow,
    yesterday: yesterdayRow,
    activeVisitors: active[0]?.active||0,
    daily: daily.map(row => splitOfDay(row, row.day)),
    topPages,
    sources, avgActiveSeconds, calculatorUsage,
    searches, categories, devices, countries, regions,
    engagement:engagement[0]||{}, categoryBehavior, clickTargets,
    recommendations:recommendations.slice(0,8)
  });
}
