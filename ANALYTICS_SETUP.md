# FeeAndNet 방문자 분석 (Cloudflare Pages + D1)

`/admin/stats.html`에서 보는 자체 방문자 통계입니다. goodlife100.com(`retirement-site`)과 같은 구조이며, 무료 플랜만 사용합니다.

## 구성

| 파일 | 역할 |
| --- | --- |
| `migrations/0001_analytics.sql` | D1 테이블·인덱스 정의 |
| `migrations/0002_is_bot.sql` | 인간 / 컴 구분용 `is_bot` 컬럼 |
| `functions/_shared/human-visitors.js` | 봇·크롤러·데이터센터 요청 판별기(수집 시점) |
| `functions/api/track.js` | `POST /api/track` — 익명 이벤트 저장(같은 오리진만 허용, `/admin` 경로 제외). 사람은 `is_bot=0`, 자동 접속은 `is_bot=1`로 함께 저장하고, 그 경로의 누적 컴 조회수를 `views`로 함께 반환 |
| `functions/api/views.js` | `GET /api/views?path=/posts/{slug}` — 해당 글의 누적 **컴** 조회수 `{path, views}` / `GET /api/views` — 전체 경로 맵 `{total, views{}}` (공개·읽기 전용) |
| `functions/api/admin/analytics.js` | `GET /api/admin/analytics?range=1d|7d|30d|6m` — Bearer `ANALYTICS_ADMIN_TOKEN` 필요. 모든 수치를 인간/컴으로 나누어 반환하고, `trend`에 기간별 시계열(블로그 글 조회·계산기 사용·컴 조회)을 함께 반환 |
| `assets/analytics.js` | 모든 공개 페이지에서 pageview / click / search / calculator / heartbeat 전송 |
| `admin/stats.html` | 한국어 관리자 통계 화면(`noindex,nofollow`) |

## 수집 이벤트

- `pageview`: 경로, 제목, 카테고리(`<body data-analytics-category>`), 유입 호스트, 기기, 국가/지역
- `calculator`: 계산기 탭 클릭 (`.tab[data-tab]`, `[data-goto-tab]`, `[data-calc-track]`) + 계산기 영역 첫 입력 (페이지당 계산기별 1회)
- `search`: `/posts/` 가이드 검색창에 입력을 멈춘 뒤 1.2초 후, 2자 이상일 때 1회
- `click`: 링크·버튼 클릭 대상
- `heartbeat`: 탭이 보이고 포커스가 있을 때만 계산한 활성 체류시간(15초 단위, 최대 60초)

## 글 누적 조회수 표시

- 경로는 `track.js`/`views.js`에서 정규화합니다(`/posts/x`, `/posts/x.html`, `/posts/x/` → `/posts/x`).
- `assets/analytics.js`가 글 페이지(`/posts/...`)의 `.page-head .meta`에 `· 👁 8 views` 배지를 자동 삽입하고, `/posts/`·홈의 글 카드(`.post-card`)에도 `· 8 views`를 붙입니다. HTML을 고칠 필요가 없어 새 글에도 자동 적용됩니다.
- 배지 숫자는 **컴 조회(`is_bot=1`)** 기준입니다. 방문자에게 조회수가 지나치게 적게 보이지 않도록 한 기준이며, 관리자 통계는 인간/컴을 따로 보여 줍니다.
- 배지 숫자는 ① `GET /api/views?path=…`(현재 누적 컴 조회)와 ② `POST /api/track` 응답의 `views`(방금 저장된 이벤트까지 반영한 값) 중 큰 값을 씁니다.
- DNT/GPC·`?exclude_analytics=1` 상태에서도 배지는 보이지만 방문은 기록되지 않습니다(읽기 전용 카운터).
- HTML은 `assets/analytics.js?v=…`, `assets/css/style.css?v=…`처럼 버전 쿼리를 붙여 캐시(`max-age=14400`)된 브라우저에도 새 파일이 적용되게 합니다.

쿠키를 쓰지 않고 localStorage의 익명 방문자 ID와 sessionStorage의 세션 ID만 사용합니다. Global Privacy Control / Do Not Track이 켜져 있으면 아무것도 보내지 않으며, 운영자는 `?exclude_analytics=1`로 자기 브라우저를 제외할 수 있습니다(`?exclude_analytics=0`으로 해제).

## 선 그래프 (조회·사용 추이)

- `/admin/stats.html` 상단에 **하루 · 일주일 · 한달 · 6개월** 탭과 SVG 선 그래프(선 3개)가 있습니다. 막대그래프는 쓰지 않습니다.
- 선 3개: **블로그 글 조회(인간, 녹색)** · **계산기 사용(인간, 주황)** · **컴 조회(자동 접속, 회색 점선, 오른쪽 축)**.
- `range`별 반환 시계열: `1d`=최근 24시간을 1시간 단위 24포인트, `7d`=일별 7포인트, `30d`=일별 30포인트, `6m`=7일 단위 26포인트. 모든 구간 경계는 KST(UTC+9) 기준입니다.
- 블로그 글 조회는 `pageview` 중 `path LIKE '/posts/%'`(인간), 계산기 사용은 `event_type='calculator'`(인간), 컴 조회는 `is_bot=1`인 모든 `pageview`를 집계합니다. 툴팁에 방문자 수(하루·일주일·한달)도 함께 표시합니다.

## 인기 게시글 TOP 10 제목 표시

- `/admin/stats`의 인기 게시글 표는 첫 줄에 **글 제목**(클릭하면 해당 글), 아래 작은 글씨에 경로를 보여 주고, 조회수를 **인간 / 컴** 두 열로 나누어 보여 줍니다.
- 제목은 ① `/posts/` 허브 글 카드(`a.post-card`의 `h3`)에서 읽은 경로→제목 맵 → ② 기본 페이지 이름(`/` = 홈 · 계산기 5종, `/posts` = 가이드 전체 목록, about/privacy/terms/contact) → ③ 통계에 저장된 `document.title`(사이트 이름 접미사 제거) 순서로 정해집니다.
- 그래서 **새 가이드를 올리면 허브에 카드만 추가하면** 통계 화면에 제목이 자동으로 나옵니다(별도 파일 갱신 불필요). 허브에 없는 경로는 ③으로 대신합니다.
- 집계 SQL도 같은 글의 주소 변형(`/posts/x`, `/posts/x.html`, `/posts/x/`, `/posts/index.html`, `/posts` vs `/posts/`)을 한 줄로 묶습니다.

## Cloudflare 설정

1. **D1**: Workers & Pages > D1 SQL Database > `feeandnet-analytics` 생성 → Console에서 `migrations/0001_analytics.sql` → `migrations/0002_is_bot.sql` 순서로 실행.
2. **Pages 프로젝트**: GitHub `timmaniax12-sketch/selller-margin-site`, 브랜치 `main`, 프레임워크 없음, 빌드 출력 디렉터리 `.`(루트).
3. **D1 바인딩**: Settings > Functions > D1 database bindings → 변수명 `DB` → `feeandnet-analytics`.
4. **Secret**: Settings > Variables and Secrets → `ANALYTICS_ADMIN_TOKEN`(32자 이상 임의 값, Secret).
5. **도메인**: Custom domains에 `feeandnet.com`, `www.feeandnet.com` 연결 후 DNS를 Cloudflare로 이전(무료 존).
6. 재배포 후 `https://feeandnet.com/admin/stats.html`에서 키를 입력해 확인.

## 확인

- `curl -s -o /dev/null -w '%{http_code}\n' https://feeandnet.com/api/track -X POST -H 'Content-Type: application/json' -d '{}'` → 200/403/400 계열이면 함수가 살아 있음(503은 D1 미연결).
- `curl -s https://feeandnet.com/api/admin/analytics` → 401이면 정상(토큰 없음).

## 날짜·시간 기준 — 한국시간(KST) 밤 12시 리셋

- 모든 집계의 하루 경계는 **한국시간(KST, UTC+9) 00:00~23:59:59**입니다. D1에는 UTC ISO 시각(`created_at`)으로 저장하고, 조회할 때 `strftime(..., '+9 hours')`와 KST 자정 경계로 잘라 셉니다.
- '오늘 방문자'·'어제 방문자'는 선택한 기간(하루·일주일·한달·6개월)과 무관하게 **KST 하루 경계**로 따로 집계합니다.
  - 2026-12-25 수정: 예전에는 어제 합계를 선택 기간의 `daily` 결과에서 꺼내 썼기 때문에, '하루'(최근 24시간) 탭에서는 어제가 그 24시간 창 안의 기록만 세어 일부만 나왔습니다(예: 어제 7명→5명). 이제 `dayTotals`(어제 00:00~다음 00:00 KST)에서 가져옵니다.
- 하루(시간대 24개)·일주일·한달·6개월(7일 묶음 26주) 그래프의 구간 경계와 주별 고유 방문자도 모두 KST 자정 기준입니다.
- 유입 경로는 페이지 조회 수가 아니라 **세션(방문)의 첫 페이지 조회 기준**으로 세고, 같은 사이트 안 이동은 `내부 이동`으로 묶습니다(예전에는 `feeandnet.com`이 유입 경로에 별도로 잡혔습니다).
- `tests/analytics-kst.test.mjs`가 KST 자정 전후(23:59:59.999 / 00:00:00.000) 표본으로 이 경계를 검증합니다: `node --experimental-sqlite tests/analytics-kst.test.mjs`

## 인간 / 컴 분리 (`is_bot`)

People and automated traffic are both stored, and every figure is shown split into 인간 (people, `is_bot=0`) and 컴 (bots, `is_bot=1`).

**1) At collection — both are stored, only labelled**
- `functions/_shared/human-visitors.js` decides whether each request is a person; `functions/api/track.js` writes the event either way with `is_bot=0` (person) or `is_bot=1` (automated). Nothing is thrown away.
- Signals: crawler/script/headless User-Agent (Googlebot, Bingbot, AhrefsBot, SemrushBot, GPTBot, ClaudeBot, OAI-SearchBot, PerplexityBot, Bytespider, Yandex, Baiduspider, DuckDuckBot, Applebot, facebookexternalhit, Naver Yeti, curl, wget, python, HeadlessChrome, Playwright, Puppeteer, Selenium, Lighthouse, uptime monitors…; added 2026-12-25: GoogleOther, Google-InspectionTool, CCBot, meta-externalagent, Claude-User, ChatGPT-User, Perplexity-User, DeepSeekBot, undici, Chrome Prefetch Proxy — names that do not end in `bot` and were missed), a missing `Accept-Language` header, Cloudflare `request.cf.asn`/`asOrganization` (AWS, GCP, Azure, Oracle, DigitalOcean, Hetzner, OVH, Vultr, Alibaba, Tencent, Huawei, Fastly, Leaseweb, Contabo, ColoCrossing…; added 2026-12-25: Linode/Akamai 63949, Scaleway 12876, Rackspace 27357, UpCloud 25697, IBM Cloud 64999), and Cloudflare `request.cf.city` inside cloud-region towns (Ashburn, Council Bluffs, Boardman, The Dalles, Prineville, Forest City, Lenoir, Boydton, Altoona, Moncks Corner, Quincy, Moses Lake…).
- **Never counted as a bot on purpose**: consumer ISPs worldwide (SK Broadband, KT, LG U+, and every home/mobile carrier), Cloudflare WARP (AS13335), Apple iCloud Private Relay (AS20940), AS15169 which includes Google Fiber, and Naver's in-app browser (its UA contains `NAVER`).
- `assets/analytics.js` also stops sending anything when `navigator.webdriver` is true or the UA says HeadlessChrome/Playwright/Puppeteer. Chrome prerendering (`document.prerendering`) sends nothing and starts only after `prerenderingchange`.

**2) At read time — two different rules**
- `/admin/stats` and `/api/admin/analytics`: visitors, pageviews, sessions and guide views come back both as people (`human`) and as computers (`bot`) for today, the selected range and all time; the top-guides table carries `human_views` and `bot_views`; the chart draws a third line for computer pageviews.
- The public `👁 N views` badge (`/api/views` and the `track.js` response): **computer views only** (`is_bot=1`), so the counter a visitor sees is not tiny.
- Other tables (sources, devices, countries, regions, searches, categories, clicks, active time) stay on the people basis.

**3) Historical rows**
- `migrations/0002_is_bot.sql` adds `analytics_events.is_bot` (default 0), so everything stored before is `is_bot=0`. Run once in the D1 Console to move past automated visits across:

```sql
UPDATE analytics_events SET is_bot = 1
WHERE visitor_id IN (
  SELECT visitor_id FROM analytics_events
  GROUP BY visitor_id
  HAVING SUM(CASE WHEN event_type IN ('heartbeat','click','calculator','search') THEN 1 ELSE 0 END) = 0
);
```
