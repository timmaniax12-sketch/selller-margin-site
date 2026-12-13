# FeeAndNet 방문자 분석 (Cloudflare Pages + D1)

`/admin/stats.html`에서 보는 자체 방문자 통계입니다. goodlife100.com(`retirement-site`)과 같은 구조이며, 무료 플랜만 사용합니다.

## 구성

| 파일 | 역할 |
| --- | --- |
| `migrations/0001_analytics.sql` | D1 테이블·인덱스 정의 |
| `functions/api/track.js` | `POST /api/track` — 익명 이벤트 저장(같은 오리진만 허용, `/admin` 경로 제외). 저장 후 그 경로의 누적 조회수를 `views`로 함께 반환 |
| `functions/api/views.js` | `GET /api/views?path=/posts/{slug}` — 해당 글의 누적 조회수 `{path, views}` / `GET /api/views` — 전체 경로 맵 `{total, views{}}` (공개·읽기 전용) |
| `functions/api/admin/analytics.js` | `GET /api/admin/analytics?range=1d|7d|30d|6m` — Bearer `ANALYTICS_ADMIN_TOKEN` 필요. `trend`에 기간별 시계열(블로그 글 조회·계산기 사용)을 함께 반환 |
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
- 배지 숫자는 ① `GET /api/views?path=…`(현재 누적)와 ② `POST /api/track` 응답의 `views`(이번 방문 저장 직후 값) 중 큰 값을 씁니다. 그래서 새로고침할 때마다 1씩 올라간다.
- DNT/GPC·`?exclude_analytics=1` 상태에서도 배지는 보이지만 방문은 기록되지 않습니다(읽기 전용 카운터).
- HTML은 `assets/analytics.js?v=…`, `assets/css/style.css?v=…`처럼 버전 쿼리를 붙여 캐시(`max-age=14400`)된 브라우저에도 새 파일이 적용되게 합니다.

쿠키를 쓰지 않고 localStorage의 익명 방문자 ID와 sessionStorage의 세션 ID만 사용합니다. Global Privacy Control / Do Not Track이 켜져 있으면 아무것도 보내지 않으며, 운영자는 `?exclude_analytics=1`로 자기 브라우저를 제외할 수 있습니다(`?exclude_analytics=0`으로 해제).

## 선 그래프 (조회·사용 추이)

- `/admin/stats.html` 상단에 **하루 · 일주일 · 한달 · 6개월** 탭과 SVG 선 그래프가 있습니다. 막대그래프는 쓰지 않습니다.
- `range`별 반환 시계열: `1d`=최근 24시간을 1시간 단위 24포인트, `7d`=일별 7포인트, `30d`=일별 30포인트, `6m`=7일 단위 26포인트. 모든 구간 경계는 KST(UTC+9) 기준입니다.
- 블로그 글 조회는 `pageview` 중 `path LIKE '/posts/%'`, 계산기 사용은 `event_type='calculator'`를 집계합니다. 툴팁에 방문자 수(하루·일주일·한달)도 함께 표시합니다.

## 인기 게시글 TOP 10 제목 표시

- `/admin/stats`의 인기 게시글 표는 첫 줄에 **글 제목**(클릭하면 해당 글), 아래 작은 글씨에 경로를 보여 줍니다.
- 제목은 ① `/posts/` 허브 글 카드(`a.post-card`의 `h3`)에서 읽은 경로→제목 맵 → ② 기본 페이지 이름(`/` = 홈 · 계산기 5종, `/posts` = 가이드 전체 목록, about/privacy/terms/contact) → ③ 통계에 저장된 `document.title`(사이트 이름 접미사 제거) 순서로 정해집니다.
- 그래서 **새 가이드를 올리면 허브에 카드만 추가하면** 통계 화면에 제목이 자동으로 나옵니다(별도 파일 갱신 불필요). 허브에 없는 경로는 ③으로 대신합니다.
- 집계 SQL도 같은 글의 주소 변형(`/posts/x`, `/posts/x.html`, `/posts/x/`, `/posts/index.html`, `/posts` vs `/posts/`)을 한 줄로 묶습니다.

## Cloudflare 설정

1. **D1**: Workers & Pages > D1 SQL Database > `feeandnet-analytics` 생성 → Console에서 `migrations/0001_analytics.sql` 실행.
2. **Pages 프로젝트**: GitHub `timmaniax12-sketch/selller-margin-site`, 브랜치 `main`, 프레임워크 없음, 빌드 출력 디렉터리 `.`(루트).
3. **D1 바인딩**: Settings > Functions > D1 database bindings → 변수명 `DB` → `feeandnet-analytics`.
4. **Secret**: Settings > Variables and Secrets → `ANALYTICS_ADMIN_TOKEN`(32자 이상 임의 값, Secret).
5. **도메인**: Custom domains에 `feeandnet.com`, `www.feeandnet.com` 연결 후 DNS를 Cloudflare로 이전(무료 존).
6. 재배포 후 `https://feeandnet.com/admin/stats.html`에서 키를 입력해 확인.

## 확인

- `curl -s -o /dev/null -w '%{http_code}\n' https://feeandnet.com/api/track -X POST -H 'Content-Type: application/json' -d '{}'` → 200/403/400 계열이면 함수가 살아 있음(503은 D1 미연결).
- `curl -s https://feeandnet.com/api/admin/analytics` → 401이면 정상(토큰 없음).
