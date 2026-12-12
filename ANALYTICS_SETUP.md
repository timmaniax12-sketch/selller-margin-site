# FeeAndNet 방문자 분석 (Cloudflare Pages + D1)

`/admin/stats.html`에서 보는 자체 방문자 통계입니다. goodlife100.com(`retirement-site`)과 같은 구조이며, 무료 플랜만 사용합니다.

## 구성

| 파일 | 역할 |
| --- | --- |
| `migrations/0001_analytics.sql` | D1 테이블·인덱스 정의 |
| `functions/api/track.js` | `POST /api/track` — 익명 이벤트 저장(같은 오리진만 허용, `/admin` 경로 제외) |
| `functions/api/admin/analytics.js` | `GET /api/admin/analytics?days=30` — Bearer `ANALYTICS_ADMIN_TOKEN` 필요 |
| `assets/analytics.js` | 모든 공개 페이지에서 pageview / click / search / calculator / heartbeat 전송 |
| `admin/stats.html` | 한국어 관리자 통계 화면(`noindex,nofollow`) |

## 수집 이벤트

- `pageview`: 경로, 제목, 카테고리(`<body data-analytics-category>`), 유입 호스트, 기기, 국가/지역
- `calculator`: 계산기 탭 클릭 (`.tab[data-tab]`, `[data-goto-tab]`, `[data-calc-track]`)
- `search`: `/posts/` 가이드 검색창에 입력을 멈춘 뒤 1.2초 후, 2자 이상일 때 1회
- `click`: 링크·버튼 클릭 대상
- `heartbeat`: 탭이 보이고 포커스가 있을 때만 계산한 활성 체류시간(15초 단위, 최대 60초)

쿠키를 쓰지 않고 localStorage의 익명 방문자 ID와 sessionStorage의 세션 ID만 사용합니다. Global Privacy Control / Do Not Track이 켜져 있으면 아무것도 보내지 않으며, 운영자는 `?exclude_analytics=1`로 자기 브라우저를 제외할 수 있습니다(`?exclude_analytics=0`으로 해제).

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
