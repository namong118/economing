# ECONOMING

20~30대 경제 초보자를 위한 경제 학습 앱입니다. AI가 수준을 진단하고, 하루 한 개씩 경제 용어를 배우고,
막히면 AI 코치 "노밍"에게 묻습니다. 종목을 추천하지 않고, 스스로 판단할 수 있게 되는 것이 목표입니다.

- 웹: <https://namong118.github.io/economing/>
  > 백엔드(Supabase)는 현재 중지 상태라 로그인·AI 코치·뉴스·지표 기능은 동작하지 않습니다. 화면은 아래 스크린샷과 [`public/guide/`](public/guide/) 를 참고해 주세요.
- Android: Google Play 비공개 테스트(테스터 12명·14일)를 마치고 공개 테스트(사전 체험판)로 등록
- 개발: 1인 개발, 2026.06 ~ 2026.08. Claude Code로 개발·테스트·배포 (커밋 312건 중 201건 공동 작성)

| 진단 | 오늘의 한잎 | AI 코치 | 지표 상세 |
|---|---|---|---|
| ![진단](public/guide/01-diagnosis.png) | ![한잎](public/guide/03-today-bite.png) | ![코치](public/guide/08-coach.png) | ![지표](public/guide/12-indicator-detail.png) |

## 주요 기능

| 기능 | 내용 |
|---|---|
| 수준 진단 | 10문항으로 경제 지식 수준을 5단계로 나누고, 설명 깊이를 맞춤 |
| 경제한잎 커리큘럼 | 13챕터 112개 용어. 용어마다 설명·인포그래픽·퀴즈 |
| 뉴스 읽기 | 네이버 뉴스 API로 가져온 경제 뉴스를 LLM이 초보자용으로 다시 씀 (3문장 요약, 핵심 3가지, 용어 풀이) |
| 경제 지표 | 코스피·환율·기준금리 등 11종을 한국은행 ECOS·통계청 KOSIS에서 직접 가져와, 판단 기준(최근 10년 이력 등)과 함께 표시 |
| AI 코치 노밍 | 커리큘럼 밖 질문에 답하고, 답마다 "오늘 5분 안에 할 수 있는 한 가지"를 붙임. 대화는 본인만 볼 수 있게 저장 |
| 경제 자립 진단·로드맵 | 비상금·부채·연금·절세 등 10개 영역 진단 후, 앱 이름·클릭 순서·소요 시간까지 적힌 실행 계획 생성 |
| 나만의 경제 사전·경제일기 | 막혔던 용어를 저장하고, 배운 것을 내 소비·생활과 연결해 기록 |

## 구조

```mermaid
flowchart LR
  APP["React 웹 / Capacitor Android"] --> AUTH["Supabase Auth<br/>카카오·구글 로그인"]
  APP --> DB[("Supabase PostgreSQL<br/>테이블 8개 · RLS")]
  APP --> EF["Supabase Edge Functions"]
  EF --> SOLAR["Upstage Solar LLM<br/>코치 · 뉴스 재작성 · 로드맵"]
  EF --> NEWS["네이버 뉴스 API"]
  EF --> STATS["한국은행 ECOS · 통계청 KOSIS"]
```

- 외부 API 키(LLM, 뉴스, 공공데이터)는 모두 Edge Function 환경 변수에만 두고, 앱에는 Supabase 공개 키만 넣습니다.
- 테이블 8개 모두 RLS를 켰습니다. 사용자 데이터 7개는 본인 행만 읽고 쓰고, 뉴스 콘텐츠 1개는 읽기만 공개합니다. 계정 삭제는 `delete-account` 함수가 로그인한 본인인지 확인한 뒤 처리합니다.
- `main` 에 push 하면 GitHub Actions가 빌드해 GitHub Pages에 배포합니다.

| 영역 | 사용 기술 |
|---|---|
| 앱 | React 19, Vite 8, React Router 7 (HashRouter), lucide-react |
| 백엔드 | Supabase (Auth, PostgreSQL, Edge Functions) |
| AI | Upstage Solar (`solar-1-mini-chat`) |
| 데이터 | 네이버 뉴스 검색 API, 한국은행 ECOS, 통계청 KOSIS |
| Android | Capacitor 8, 카카오·구글 소셜 로그인 |
| 배포 | GitHub Actions → GitHub Pages |

## 콘텐츠를 데이터로 정한 과정

처음에는 뉴스로 콘텐츠를 자동 생성하려 했습니다. 실제로 측정해 보니 판단이 여러 번 뒤집혔고, 유한한 커리큘럼으로 방향을 바꿨습니다.
자세한 기록은 [개발일지](개발일지.md)의 2026-07-26 항목에 있습니다.

- **측정**: 경제 뉴스 420건에서 개념어를 기존 콘텐츠와 상관없이 먼저 뽑은 뒤 대조했습니다. 기사 단위 커버리지는 21.6%였고, 상위 10개 콘텐츠가 노출의 96.8%를 차지했습니다.
- **잘못된 지표 버리기**: "카테고리가 있는가" 기준 커버리지는 콘텐츠를 하나도 늘리지 않았는데 71.6%에서 95.9%까지 올랐습니다. 매핑 한 줄로 갭이 0이 되는 지표라서 쓰지 않았습니다.
- **AI 검증은 묻는 방식이 결과를 바꿈**: 같은 모델·같은 데이터로 "이 매핑이 맞나?"라고 묻자 76%가 맞다고 나왔습니다. "틀렸다고 가정하고 이유를 찾아라"로 바꿔 본문을 함께 주자 13%로 떨어졌습니다. 후보 목록을 줬는데도 없는 콘텐츠를 지어낸 경우가 7건 있었습니다. 그래서 참조 필드는 사람이 보기 전에 코드로 먼저 대조하기로 했습니다.
- **결정**: 자동 생성 파이프라인은 보류했습니다. 검증 비용이 제작 비용보다 클 수 있다고 봤기 때문입니다. 갭 개념 224개를 [백로그](docs/content-backlog.md)로 남기고, 이를 근거로 커리큘럼 112개와 순서를 정했습니다([커리큘럼](docs/curriculum/README.md)).

## 품질 검사

콘텐츠 누락은 에러 없이 조용히 실패합니다. 실제로 퀴즈 10개가 빠져서, 홈의 "한잎 퀴즈 풀기" 할 일이 7일에 하루꼴로 완료할 수 없는 상태였습니다.
그래서 콘텐츠를 늘리기 전에 검사 스크립트를 만들었습니다.

```bash
npm run check:content
```

- 한잎·퀴즈·인포그래픽 짝 누락, 고아 id, id 중복, 깨진 `relatedTerms` 참조, 퀴즈 구조를 검사하고, 문제가 있으면 종료 코드 1을 냅니다.
- 퀴즈 정답 위치 분포도 봅니다. 기존 60문항은 98%의 정답이 2~3번에 몰려 사실상 2지선다였습니다. 고정 시드로 섞은 뒤 인덱스가 아니라 정답 텍스트로 대조해 확인했습니다.

`scripts/` 의 나머지 스크립트(갭 분석, 한계 효용 곡선, 커리큘럼 생성)는 위 결정을 내릴 때 쓴 일회성 분석 도구입니다.

## 실행

```bash
npm install
npm run dev               # 로컬 개발 서버
npm run build             # 웹 빌드
npm run lint
npm run check:content     # 콘텐츠 정합성 검사
npm run cap:sync          # Android 빌드용 동기화
```

앱 빌드에는 환경 변수 `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` 가 필요합니다. `VITE_MOCK_AUTH=true` 로 두면 로그인 없이 화면을 확인할 수 있습니다.
Edge Function에는 Supabase secret으로 `SOLAR_API_KEY`, `NAVER_CLIENT_ID`, `NAVER_CLIENT_SECRET`, `ECOS_API_KEY`, `KOSIS_API_KEY` 를 넣습니다.
DB 스키마는 [`supabase/schema.sql`](supabase/schema.sql) 에 있습니다. `solar` 함수를 배포하기 전에 [`supabase/solar-rate-limit.sql`](supabase/solar-rate-limit.sql) 을 먼저 실행해야 합니다.

## 기록

- [개발일지](개발일지.md): 2026-07 이후. 문제·원인·해결과 판단이 뒤집힌 과정
- [DEVLOG](DEVLOG.md): 2026-06 초기 개발 (카카오 로그인 오류, GitHub Pages 딥링크 404 → HashRouter 전환 등)

## 한계

- LLM 호출 함수(`solar`)는 프롬프트를 앱에서 받습니다. 그래서 공개 키만 있으면 앱 밖에서도 부를 수 있습니다.
  대신 함수가 입력 길이를 제한하고, 24시간 기준 호출 횟수를 셉니다(로그인 사용자 200회, 비로그인 IP 60회, 전체 3,000회).
  IP는 해시로만 저장하고, 질문·답변 내용은 저장하지 않습니다([`supabase/solar-rate-limit.sql`](supabase/solar-rate-limit.sql)).
  프롬프트를 서버로 옮겨 용도별 함수로 나누는 일은 남아 있습니다.
- 콘텐츠 노출이 소수 용어에 몰리는 문제(상위 10개가 96.8%)는 콘텐츠를 늘려도 저절로 풀리지 않습니다. 최근 노출 이력에 따라 순위를 낮추는 로직이 따로 필요합니다.
- 자동 테스트는 콘텐츠 정합성 검사뿐이고, 화면·기능 테스트는 수동으로 했습니다.
