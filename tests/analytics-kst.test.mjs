/*
 * 방문자 통계 KST(한국시간) 경계·집계 단위 테스트 — FeeAndNet (feeandnet.com)
 * 실행: node --experimental-sqlite tests/analytics-kst.test.mjs
 *  (Node 22.11의 node:sqlite는 --experimental-sqlite 플래그가 필요합니다.)
 *
 * functions/api/admin/analytics.js 의 onRequestGet 을 메모리 SQLite(D1과 같은 SQLite)에
 * 대고 실제로 호출해, 한국시간 밤 12시(00:00 KST) 리셋 경계와 집계 방식을 검증한다.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOST = 'feeandnet.com';
const TOKEN = 'k'.repeat(32);
const NOW = Date.parse('2026-12-25T00:45:00.000Z'); // 2026-12-25 09:45 KST

const { onRequestGet } = await import('../functions/api/admin/analytics.js');
const { classify } = await import('../functions/_shared/human-visitors.js');

let passed = 0;
const tasks = [];
function test(name, fn) { tasks.push([name, fn]); }

function makeDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(fs.readFileSync(path.join(ROOT, 'migrations/0001_analytics.sql'), 'utf8'));
  db.exec(fs.readFileSync(path.join(ROOT, 'migrations/0002_is_bot.sql'), 'utf8'));
  const mk = (sql, args) => ({
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async () => db.prepare(sql).get(...args) ?? null,
    run: async () => db.prepare(sql).run(...args),
  });
  const DB = {
    prepare(sql) {
      return {
        bind(...args) { return mk(sql, args); },
        all: async () => ({ results: db.prepare(sql).all() }),
        first: async () => db.prepare(sql).get() ?? null,
        run: async () => db.prepare(sql).run(),
      };
    },
  };
  return { db, DB };
}

function insertEvent(db, e) {
  db.prepare(`INSERT INTO analytics_events
    (event_type,path,title,category,query,target,referrer_host,device,country,region,visitor_id,session_id,duration_seconds,is_bot,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    e.type || 'pageview', e.path || '/', e.title || '', e.category || '', e.query || '', e.target || '',
    e.referrer_host || '', e.device || 'desktop', e.country || 'KR', e.region || '',
    e.visitor || 'visitor0000001', e.session || 'session0000001', e.duration || 0,
    e.is_bot ?? 0, e.created_at
  );
}

async function api(db, range, { now = NOW, token = TOKEN } = {}) {
  const realNow = Date.now;
  Date.now = () => now;
  try {
    const req = new Request(`https://${HOST}/api/admin/analytics?range=${range}`, {
      headers: { Authorization: 'Bearer ' + token },
    });
    const res = await onRequestGet({ request: req, env: { DB: db, ANALYTICS_ADMIN_TOKEN: TOKEN } });
    return { status: res.status, body: await res.json() };
  } finally {
    Date.now = realNow;
  }
}

/* ── 표본 데이터: 모든 시각은 UTC(ISO)로 적고, 주석에 KST를 병기 ───────── */
const { db, DB } = makeDb();
// 12-24 01:00 KST (12-23 16:00Z) — 어제, '최근 24시간' 창 밖
insertEvent(db, { created_at: '2026-12-23T16:00:00.000Z', visitor: 'visitorAAAA0001', session: 'sessionAAAA0001', path: '/posts/a' });
// 12-24 05:00 KST (12-23 20:00Z) — 어제, '최근 24시간' 창 밖
insertEvent(db, { created_at: '2026-12-23T20:00:00.000Z', visitor: 'visitorCCCC0001', session: 'sessionCCCC0001' });
// 12-24 23:59:59.999 KST (12-24 14:59:59.999Z) — 어제의 마지막 순간
insertEvent(db, { created_at: '2026-12-24T14:59:59.999Z', visitor: 'visitorAAAA0001', session: 'sessionAAAA0002' });
// 12-25 00:00:00.000 KST (12-24 15:00:00.000Z) — 오늘의 첫 순간
insertEvent(db, { created_at: '2026-12-24T15:00:00.000Z', visitor: 'visitorBBBB0001', session: 'sessionBBBB0001', referrer_host: 'www.google.com', path: '/posts/b' });
// 12-25 09:10 KST — 같은 세션 안에서의 페이지 이동(내부 이동)
insertEvent(db, { created_at: '2026-12-25T00:10:00.000Z', visitor: 'visitorBBBB0001', session: 'sessionBBBB0001', referrer_host: 'www.' + HOST, path: '/posts/b' });
// 12-25 09:20 KST — 같은 사이트 링크를 새 탭으로 열어 새 세션 시작(내부 이동)
insertEvent(db, { created_at: '2026-12-25T00:20:00.000Z', visitor: 'visitorDDDD0001', session: 'sessionDDDD0001', referrer_host: HOST });
// 12-25 09:30 KST — 외부 검색(분류되지 않는 곳은 호스트 그대로)
insertEvent(db, { created_at: '2026-12-25T00:30:00.000Z', visitor: 'visitorEEEE0001', session: 'sessionEEEE0001', referrer_host: 'www.bing.com' });
// 자동 접속(컴) — 사람 수치에서 빠져야 함
insertEvent(db, { created_at: '2026-12-25T00:35:00.000Z', visitor: 'botvisitor0001', session: 'botsession0001', referrer_host: 'google.com', is_bot: 1 });
insertEvent(db, { created_at: '2026-12-24T16:00:00.000Z', visitor: 'botvisitor0001', session: 'botsession0002', referrer_host: 'google.com', is_bot: 1 });
// 12-12 12:00 KST — 7일 밖, 전체 누적에만 포함
insertEvent(db, { created_at: '2026-12-12T03:00:00.000Z', visitor: 'visitorFFFF0001', session: 'sessionFFFF0001' });

const r1d = await api(DB, '1d');
const r7d = await api(DB, '7d');
const r30d = await api(DB, '30d');
const r6m = await api(DB, '6m');

test('오늘·어제는 KST 00:00 경계로 나뉜다 (23:59:59.999 vs 00:00:00.000)', () => {
  assert.equal(r7d.body.today.day, '2026-12-25');
  assert.equal(r7d.body.yesterday.day, '2026-12-24');
  assert.equal(r7d.body.yesterday.human.pageviews, 3);   // 01:00 · 05:00 · 23:59:59.999
  assert.equal(r7d.body.yesterday.human.visitors, 2);    // A(2회) · C
  assert.equal(r7d.body.today.human.pageviews, 4);
  assert.equal(r7d.body.today.human.visitors, 3);       // B · D · E
});

test("'하루'(range=1d)에서도 어제 합계는 어제 하루 전체다 (최근 24시간 창에 잘리지 않음)", () => {
  // 09:45 KST 기준 최근 24시간 창은 어제 10:00 KST부터 시작하므로,
  // 예전에는 어제 행이 그 창 안의 기록만 세어 1명/1회로 잘못 나왔다.
  assert.equal(r1d.body.totals.human.pageviews, 5);      // 12-24 23:59:59.999 + 오늘 4
  assert.equal(r1d.body.totals.human.visitors, 4);       // A · B · D · E
  assert.equal(r1d.body.yesterday.human.pageviews, 3);
  assert.equal(r1d.body.yesterday.human.visitors, 2);
  assert.equal(r1d.body.today.human.visitors, 3);
  assert.equal(r1d.body.today.human.pageviews, 4);
});

test('오늘·어제는 기간 탭(1d·7d·30d·6m)과 상관없이 같은 값이다', () => {
  for (const r of [r1d, r7d, r30d, r6m]) {
    assert.deepEqual(r.body.today, r7d.body.today);
    assert.deepEqual(r.body.yesterday, r7d.body.yesterday);
  }
});

test('1d 시간대 버킷은 KST 시각 라벨과 값이 맞다', () => {
  const p = r1d.body.trend.points;
  assert.equal(p.length, 24);
  assert.equal(p[0].label, '10시');                       // 어제 10:00 KST
  assert.equal(p[p.length - 1].label, '09시');            // 오늘 09:00 KST
  assert.equal(p.find(x => x.label === '23시').pageviews, 1); // 12-24 23:59:59.999
  assert.equal(p.find(x => x.label === '00시').pageviews, 1); // 12-25 00:00:00.000
  assert.equal(p.find(x => x.label === '09시').pageviews, 3); // 09:10 · 09:20 · 09:30
});

test('7d 일별 포인트가 KST 날짜에 맞게 떨어진다', () => {
  const p = r7d.body.trend.points;
  assert.equal(p.length, 7);
  assert.equal(p[p.length - 1].label, '12/25');
  assert.equal(p[p.length - 2].label, '12/24');
  assert.equal(p[p.length - 2].pageviews, 3);
  assert.equal(p[p.length - 2].visitors, 2);
  assert.equal(p[p.length - 1].visitors, 3);
});

test('유입 경로는 세션의 첫 페이지 기준이고 내부 이동을 따로 묶는다', () => {
  const src = Object.fromEntries(r7d.body.sources.map(s => [s.source, s.visits]));
  assert.equal(src['내부 이동'], 1);       // D의 새 세션만 (B 세션의 이동은 새 유입이 아님)
  assert.equal(src['직접 방문'], 3);        // A1 · C · A2 세션
  assert.equal(src['Google'], 1);
  const sum = Object.values(src).reduce((a, b) => a + b, 0);
  assert.equal(sum, r7d.body.totals.human.sessions); // 유입 합 = 세션 수
});

test('봇(is_bot=1)은 사람 방문자·페이지 조회에서 빠진다', () => {
  assert.equal(r7d.body.totals.human.pageviews, 7);
  assert.equal(r7d.body.totals.bot.pageviews, 2);
  assert.equal(r7d.body.today.human.visitors, 3);   // botvisitor0001이 섞이지 않음
});

test('기간 순방문자는 날짜가 달라도 같은 사람을 한 번만 센다', () => {
  assert.equal(r7d.body.totals.human.visitors, 5);  // A(어제) · C · B · D · E
  assert.equal(r30d.body.totals.human.visitors, 6);  // + F(12-12)
  assert.equal(r30d.body.allTime.human.visitors, 6);
  assert.equal(r30d.body.allTime.human.pageviews, 8);
});

test('6개월 주별 방문자는 주마다 고유 방문자로 다시 센다', () => {
  const last = r6m.body.trend.points[r6m.body.trend.points.length - 1];
  assert.equal(last.visitors, 5);   // 12/19~12/25: A·C·B·D·E
  assert.equal(last.pageviews, 7);
  const prev = r6m.body.trend.points[r6m.body.trend.points.length - 2];
  assert.equal(prev.visitors, 1);   // 12/12~12/18: F
});

test('주간 고유 방문자: 같은 사람이 같은 주 이틀에 걸쳐 와도 1명', async () => {
  const s = makeDb();
  insertEvent(s.db, { created_at: '2026-12-21T01:00:00.000Z', visitor: 'weekVisitor0001', session: 'weekSession0001' }); // 12-21 10:00 KST
  insertEvent(s.db, { created_at: '2026-12-23T01:00:00.000Z', visitor: 'weekVisitor0001', session: 'weekSession0002' }); // 12-23 10:00 KST
  insertEvent(s.db, { created_at: '2026-12-22T01:00:00.000Z', visitor: 'weekVisitor0002', session: 'weekSession0003' });
  const r = await api(s.DB, '6m');
  const last = r.body.trend.points[r.body.trend.points.length - 1];
  assert.equal(last.visitors, 2);
  assert.equal(last.pageviews, 3);
  assert.equal(r.body.totals.human.visitors, 2); // 기간 순방문자도 고유
});

test('토큰이 없거나 틀리면 401', async () => {
  const a = await api(DB, '7d', { token: 'wrong-token-wrong-token-wrong-token' });
  assert.equal(a.status, 401);
});

/* ── 봇 필터 (human-visitors.js) ─────────────────────────────────── */
test('봇 UA·헤더·ASN 판별: 사람은 통과, 봇은 걸러진다', () => {
  const H = (ua) => ({ ua, language: 'ko-KR', cf: { asn: 4766, country: 'KR', city: 'Suwon' } });
  // 사람 (모바일·인앱 포함)
  assert.equal(classify(H('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36')), '');
  assert.equal(classify(H('Mozilla/5.0 (Linux; Android 10; CUBOT X30) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36')), '');
  assert.equal(classify(H('Mozilla/5.0 (Linux; Android 13; wv) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36 NAVER/12.3')), '');
  assert.equal(classify({ ua: 'Mozilla/5.0 Chrome/131', language: 'en-US', cf: { asn: 13335 } }), '');  // Cloudflare WARP
  assert.equal(classify({ ua: 'Mozilla/5.0 Chrome/131', language: 'en-US', cf: { asn: 15169, city: 'Kansas City' } }), ''); // Google Fiber 포함 ASN
  // 봇
  assert.notEqual(classify(H('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)')), '');
  assert.notEqual(classify(H('Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GoogleOther) Chrome/131.0 Safari/537.36')), '');
  assert.notEqual(classify(H('CCBot/2.0 (https://commoncrawl.org/faq/)')), '');
  assert.notEqual(classify(H('meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)')), '');
  assert.notEqual(classify(H('Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-User/1.0; +Claude-User@anthropic.com)')), '');
  assert.notEqual(classify(H('curl/8.5.0')), '');
  assert.notEqual(classify({ ua: 'Mozilla/5.0 Chrome/131', language: 'en-US', cf: { asn: 16509 } }), '');
  assert.notEqual(classify({ ua: 'Mozilla/5.0 Chrome/131', language: 'en-US', cf: { country: 'US', region: 'Iowa', city: 'Council Bluffs' } }), '');
  assert.notEqual(classify({ ua: 'Mozilla/5.0 Chrome/131', language: null, cf: {} }), '');
});

for (const [name, fn] of tasks) {
  try { await fn(); passed++; console.log('  ✓ ' + name); }
  catch (err) { console.error('  ✗ ' + name); console.error(err); process.exitCode = 1; }
}
console.log(`\n${passed} passed${process.exitCode ? ' (with failures)' : ''}`);
