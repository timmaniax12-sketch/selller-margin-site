const json = (data, status=200) => Response.json(data, { status, headers:{'Cache-Control':'no-store'} });

/* ── 기간 정의 ───────────────────────────────────────────────────────────────
   1d  : 최근 24시간을 1시간 단위 24포인트
   7d  : 최근 7일을 하루 단위 7포인트
   30d : 최근 30일을 하루 단위 30포인트
   6m  : 최근 26주를 7일 단위 26포인트
   모든 구간 경계는 한국시간(KST, UTC+9) 기준으로 계산합니다. */
const RANGE_DEFS = {
  '1d':  { days:1,   unit:'hour', count:24, label:'하루' },
  '7d':  { days:7,   unit:'day',  count:7,  label:'일주일' },
  '30d': { days:30,  unit:'day',  count:30, label:'한달' },
  '6m':  { days:182, unit:'week', count:26, label:'6개월' }
};

const KST_MS = 9 * 3600 * 1000;
const pad2 = (n) => String(n).padStart(2, '0');
const kst = (ms) => new Date(ms + KST_MS);           // UTC 게터 = KST 값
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

  /* week: 마지막 구간이 오늘까지 이어지도록 26주를 일요일 기준이 아닌 7일 묶음으로 자릅니다. */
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

export async function onRequestGet({ request, env }) {
  if (!env.DB) return json({ error:'D1 데이터베이스가 연결되지 않았습니다.' },503);
  if (!env.ANALYTICS_ADMIN_TOKEN) return json({ error:'ANALYTICS_ADMIN_TOKEN 환경변수가 설정되지 않았습니다.' },503);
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
  const todaySince = new Date(Date.UTC(nowK.getUTCFullYear(), nowK.getUTCMonth(), nowK.getUTCDate()) - KST_MS).toISOString();
  const q = async (sql,...args) => (await env.DB.prepare(sql).bind(...args).all()).results || [];

  const [totals, allTime, daily, topPages, searches, categories, devices, countries, regions, engagement, categoryBehavior, clickTargets, sources, calculatorUsage, trendRows, visitRows, botRange, botToday] = await Promise.all([
    q(`SELECT COUNT(*) pageviews, COUNT(DISTINCT visitor_id) visitors, COUNT(DISTINCT session_id) sessions FROM analytics_events WHERE event_type='pageview' AND is_bot=0 AND created_at>=?`,since),
    q(`SELECT COUNT(*) pageviews, COUNT(DISTINCT visitor_id) visitors FROM analytics_events WHERE event_type='pageview' AND is_bot=0`),
    q(`SELECT strftime('%Y-%m-%d', created_at, '+9 hours') day, COUNT(*) pageviews, COUNT(DISTINCT visitor_id) visitors FROM analytics_events WHERE event_type='pageview' AND is_bot=0 AND created_at>=? GROUP BY day ORDER BY day`,since),
    /* 인기 게시글: 같은 글의 주소 변형(/posts/x, /posts/x.html, /posts/x/, /posts/index.html)을
       한 줄로 묶고, 화면에서는 path 열 대신 이벤트에 저장된 title을 씁니다. */
    q(`SELECT COALESCE(NULLIF(CASE
         WHEN path IS NULL OR path='' OR path='/' OR path='/index.html' THEN '/'
         WHEN path LIKE '%/index.html' THEN rtrim(substr(path,1,length(path)-11),'/')
         WHEN path LIKE '%.html' THEN rtrim(substr(path,1,length(path)-5),'/')
         ELSE rtrim(path,'/')
       END,''),'/') path, MAX(title) title, COUNT(*) views, COUNT(DISTINCT visitor_id) visitors, MAX(category) category FROM analytics_events WHERE event_type='pageview' AND is_bot=0 AND created_at>=? GROUP BY 1 ORDER BY views DESC LIMIT 10`,since),
    q(`SELECT query, COUNT(*) searches FROM analytics_events WHERE event_type='search' AND is_bot=0 AND query<>'' AND created_at>=? GROUP BY query ORDER BY searches DESC LIMIT 20`,since),
    q(`SELECT category, COUNT(*) views FROM analytics_events WHERE event_type='pageview' AND is_bot=0 AND category<>'' AND created_at>=? GROUP BY category ORDER BY views DESC`,since),
    q(`SELECT device, COUNT(*) views FROM analytics_events WHERE event_type='pageview' AND is_bot=0 AND created_at>=? GROUP BY device`,since),
    q(`SELECT country, COUNT(DISTINCT visitor_id) visitors FROM analytics_events WHERE event_type='pageview' AND is_bot=0 AND created_at>=? GROUP BY country ORDER BY visitors DESC LIMIT 10`,since),
    q(`SELECT country, region, COUNT(DISTINCT visitor_id) visitors FROM analytics_events WHERE event_type='pageview' AND is_bot=0 AND region<>'' AND created_at>=? GROUP BY country,region ORDER BY visitors DESC LIMIT 15`,since),
    q(`SELECT COUNT(*) heartbeats, SUM(duration_seconds) active_seconds FROM analytics_events WHERE event_type='heartbeat' AND is_bot=0 AND created_at>=?`,since),
    q(`SELECT category, SUM(CASE WHEN event_type='pageview' THEN 1 ELSE 0 END) views, SUM(CASE WHEN event_type='click' THEN 1 ELSE 0 END) clicks, SUM(CASE WHEN event_type='heartbeat' THEN duration_seconds ELSE 0 END) active_seconds FROM analytics_events WHERE is_bot=0 AND created_at>=? AND category<>'' GROUP BY category`,since),
    q(`SELECT target, COUNT(*) clicks, MAX(category) category FROM analytics_events WHERE event_type='click' AND is_bot=0 AND target<>'' AND created_at>=? GROUP BY target ORDER BY clicks DESC LIMIT 20`,since),
    q(`SELECT CASE WHEN referrer_host IS NULL OR referrer_host='' THEN '직접 방문' WHEN lower(referrer_host) LIKE '%google.%' THEN 'Google' WHEN lower(referrer_host) LIKE '%bing.%' THEN 'Bing' WHEN lower(referrer_host) LIKE '%duckduckgo.%' THEN 'DuckDuckGo' WHEN lower(referrer_host) LIKE '%yahoo.%' THEN 'Yahoo' WHEN lower(referrer_host) LIKE '%naver.%' THEN 'Naver' WHEN lower(referrer_host) LIKE '%chatgpt.%' OR lower(referrer_host) LIKE '%openai.%' THEN 'ChatGPT' WHEN lower(referrer_host) LIKE '%perplexity%' THEN 'Perplexity' WHEN lower(referrer_host) LIKE '%pinterest.%' THEN 'Pinterest' WHEN lower(referrer_host) LIKE '%facebook.%' THEN 'Facebook' WHEN lower(referrer_host) LIKE '%reddit.%' THEN 'Reddit' WHEN lower(referrer_host) LIKE '%x.com' OR lower(referrer_host) LIKE '%twitter.%' THEN 'X (Twitter)' ELSE referrer_host END source, COUNT(*) visits FROM analytics_events WHERE event_type='pageview' AND is_bot=0 AND created_at>=? GROUP BY source ORDER BY visits DESC LIMIT 20`,since),
    q(`SELECT target, COUNT(*) uses FROM analytics_events WHERE event_type='calculator' AND is_bot=0 AND created_at>=? GROUP BY target ORDER BY uses DESC LIMIT 15`,since),
    q(`SELECT ${keyExpr} AS k,
         SUM(CASE WHEN event_type='pageview' AND path LIKE '/posts/%' THEN 1 ELSE 0 END) blog,
         SUM(CASE WHEN event_type='calculator' THEN 1 ELSE 0 END) calc
       FROM analytics_events
       WHERE is_bot=0 AND created_at>=? AND (event_type='calculator' OR (event_type='pageview' AND path LIKE '/posts/%'))
       GROUP BY k`,since),
    q(`SELECT ${keyExpr} AS k, COUNT(*) pageviews, COUNT(DISTINCT visitor_id) visitors
       FROM analytics_events WHERE event_type='pageview' AND is_bot=0 AND created_at>=? GROUP BY k`,since),
    /* 화면에 '제외된 자동 접속'을 함께 보여 주기 위한 값 (사람 통계에는 넣지 않음) */
    q(`SELECT COUNT(*) pageviews, COUNT(DISTINCT visitor_id) visitors FROM analytics_events WHERE event_type='pageview' AND is_bot=1 AND created_at>=?`,since),
    q(`SELECT COUNT(*) pageviews, COUNT(DISTINCT visitor_id) visitors FROM analytics_events WHERE event_type='pageview' AND is_bot=1 AND created_at>=?`,todaySince)
  ]);

  /* ── 선 그래프용 시계열: 버킷을 먼저 만들고 D1 집계값을 채웁니다. ────────── */
  const points = buckets.map((b) => ({
    key: b.key, label: b.label, detail: b.detail,
    from: new Date(b.from).toISOString(), to: new Date(b.to).toISOString(),
    blogViews: 0, calculatorUses: 0, visitors: 0, pageviews: 0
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
    points[i].blogViews += Number(row.blog) || 0;
    points[i].calculatorUses += Number(row.calc) || 0;
  }
  for (const row of visitRows) {
    const i = bucketIndex(row.k);
    if (i < 0) continue;
    points[i].pageviews += Number(row.pageviews) || 0;
    points[i].visitors += Number(row.visitors) || 0;
  }
  /* 주별 구간의 방문자 합은 하루 단위 순방문자를 더한 값이라 중복되므로 값만 두고 표시하지 않습니다. */
  if (def.unit === 'week') points.forEach((p) => { p.visitors = null; });

  const blogViews = points.reduce((s, p) => s + p.blogViews, 0);
  const calculatorUses = points.reduce((s, p) => s + p.calculatorUses, 0);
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
      calculatorUses,
      pageviews: Number(totals[0]?.pageviews || 0),
      visitors: Number(totals[0]?.visitors || 0),
      averageBlogViews: Math.round(blogViews / points.length),
      averageCalculatorUses: Math.round(calculatorUses / points.length)
    }
  };

  const today = kstDay(Date.now());
  const yesterday = kstDay(Date.now() - 86400000);
  const todayRow = daily.find(x=>x.day===today) || {pageviews:0,visitors:0};
  const yesterdayRow = daily.find(x=>x.day===yesterday) || {pageviews:0,visitors:0};
  const active = await q(`SELECT COUNT(DISTINCT visitor_id) active FROM analytics_events WHERE is_bot=0 AND created_at>=?`,new Date(Date.now()-5*60000).toISOString());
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
  return json({ days, range, rangeLabel:def.label, trend, totals:totals[0]||{}, allTime:allTime[0]||{}, bots:{ range:botRange[0]||{pageviews:0,visitors:0}, today:botToday[0]||{pageviews:0,visitors:0} }, sources, avgActiveSeconds, calculatorUsage, today:todayRow, yesterday:yesterdayRow, activeVisitors:active[0]?.active||0, daily, topPages, searches, categories, devices, countries, regions, engagement:engagement[0]||{}, categoryBehavior, clickTargets, recommendations:recommendations.slice(0,8) });
}
