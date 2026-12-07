# LottoPGC — 프로젝트 개요 및 개발 주요 내용 핸드오프 문서

> 이 문서는 프로젝트를 다른 워크스페이스(예: `C:\dev\toy\PGCMomentum\lotto`)로 이전한 뒤 새 대화에서도 프로젝트의 목표, 아키텍처, 설계 결정 사항, 실행·검증 방법을 즉시 파악할 수 있도록 정리한 기준 문서입니다.

---

## 1. 프로젝트 목표 및 핵심 컨셉

1. **동행복권 로또 6/45 실데이터 수집 및 기간별 조회**
   * 동행복권 API에서 1회차부터 최신 회차까지 전체 당첨 이력을 수집해 로컬 JSON(`data/lotto_draws.json`)에 캐싱합니다.
   * 최근 3개월 / 6개월 / 1년 / 3년 / 전체 / 회차 직접 지정 및 **보너스 번호 포함 ON/OFF**(`6/45 = 13.33%` vs `7/45 = 15.56%`)를 전역 기준으로 전환할 수 있습니다.
2. **평균 수렴 주기(`W*`) 및 번호별 당첨 확률 분석**
   * 선택 기간 내 1~45번의 출현 횟수·당첨 확률·이론 평균 대비 편차(%p)·편차 지수(Z)·연속 미출현 회차를 계산합니다.
   * 전체 과거 이력에서 관찰 윈도우 `W`(`10~300회`)를 넓혀가며 실제 평균 오차(MAD)와 이론 이항분포 기대 오차를 비교해, 편차가 허용 임계치(기본 `2.5%p`) 이내로 안정화되는 **대표 수렴 주기(`W*`)** 와 **번호별 평균 복귀 소요 회차**를 도출합니다.
3. **확장형 5종 예측 알고리즘 & 사용자 직감 번호 집약(커버링 휠)**
   * 5개 알고리즘을 개별 ON/OFF 및 가중치 슬라이더로 복합 적용할 수 있으며, 새 알고리즘은 `src/algorithms/registry.ts`에 등록하는 플러그인 구조로 설계했습니다.
   * 사용자가 **1차 직감 픽 6개와 2차 후보 픽 6개에서 각각 1~2개씩만 맞히지만 여러 장에 분산되어 상위 등수로 못 모이는 패턴(징크스)** 을 역이용해, 1·2차 직감 번호를 한 줄당 예상 적중 개수(`1~2개`)만 겹침 없이 분할 배치하고 나머지 자리를 통계 상위 번호로 채워주는 전용 집약 로직을 탑재했습니다.
4. **실제 구매 흐름에 맞춘 4단계 위자드 & 5,000원 용지별 출력**
   * 총 구매 금액·동일번호 게임 수·세트 수를 정하면 5,000원(`A~E` 5줄) 용지 단위로 자동 배분해 주며, 용지마다 서로 다른 전략 프리셋을 지정할 수 있습니다.
5. **단독 실행 데스크톱 창 경험 & 추후 확장 호환성**
   * 콘솔 창 없는 더블클릭 실행기(`LottoPGC.vbs`)로 Edge/Chrome `--app` 모드 독립 창을 실행하며, 추후 **PHP 서버 배포**, **Tauri v2 `.exe` 빌드**, **Android(AOS) 모바일 앱** 전환 시 React + TypeScript 프론트엔드·알고리즘 코드를 그대로 재사용할 수 있도록 분리했습니다.

---

## 2. 기술 스택 및 환경 참고

* **프론트엔드 / 알고리즘 / 테스트:** React 18, TypeScript, Vite 6, Vitest 2, `lucide-react` (커스텀 인터랙티브 SVG 차트 직접 구현)
* **로컬 백엔드 / 데이터 수집:** Node.js v22 ESM (`node:http`, `fetch`, `node:child_process`)
* **단독 앱 런처:** `LottoPGC.vbs`, `start_lotto.cmd` (Windows CP949 인코딩 문제 방지를 위해 **순수 영문 ASCII**로 작성)
* **Windows PowerShell 주의사항:** 이 환경에서는 실행 정책으로 `npm.ps1`이 차단될 수 있으므로 터미널 명령은 **`npm.cmd`**, **`npx.cmd`** 로 실행합니다.

---

## 3. 디렉터리 및 주요 파일 구조

```text
lotto/
├── package.json
├── tsconfig.json
├── vite.config.ts                  # Vite 설정 + 개발 모드 공용 /api 미들웨어 통합
├── vitest.config.ts
├── index.html
├── LottoPGC.vbs                    # 콘솔 숨김 단독 데스크톱 창 실행기 (ASCII)
├── start_lotto.cmd                 # 배치 실행 스크립트 (ASCII)
├── doc/
│   ├── PROJECT_OVERVIEW.md         # 본 프로젝트 개요 문서
│   └── ALGORITHM_EXTENSION_GUIDE.md # 새 알고리즘 추가 시 필수 수정 체크리스트 (로또·연금복권)
├── scripts/
│   └── sync-draws.mjs              # 동행복권 전체 이력 CLI 동기화 스크립트
├── server/
│   ├── lottoService.mjs            # 동행복권 API 수집·증분 캐싱, user_state.json 입출력
│   ├── entropyService.mjs          # NIST Randomness Beacon v2.0 512비트 물리 난수 캐시
│   ├── apiMiddleware.mjs           # /api/* 공용 라우터 (Vite dev & 프로덕션 공유)
│   └── index.mjs                   # dist/ 서빙, 모니터 WorkingArea 기반 1160×820 중앙 앱 창 실행, 하트비트 자동 종료
├── data/
│   ├── lotto_draws.json            # 수집된 동행복권 전체 당첨 이력 (초기 동기화 기준 1,252회차)
│   ├── user_state.json             # 저장 번호, 직감 이력, 사용자 프리셋, 구매 계획, 가중치
│   └── .app-profile/               # 단독 앱 창 전용 경량 브라우저 프로필 (창 크기·위치 고정용)
└── src/
    ├── main.tsx
    ├── App.tsx                     # 상단 3대 메뉴(정보 확인 / 번호 뽑기 / 결과) + 좌측 사이드바 + 상태 관리
    ├── styles/app.css              # 다크 테마, 7×7 OMR 용지 스타일, 2열 콤팩트 결과 용지 그리드
    ├── types/lotto.ts              # 핵심 데이터·알고리즘·구매계획·사용자상태 타입
    ├── services/dataClient.ts      # /api/* 클라이언트 (draws, sync, entropy, user-state, heartbeat)
    ├── utils/
    │   ├── ballColors.ts           # 동행복권 구간별 볼 색상 (1~10 노랑 ~ 41~45 초록)
    │   ├── combinatorics.ts        # 합계·홀짝·고저·연속수·AC(분산도) 필터 및 당첨 등수 채점
    │   └── secureRng.ts            # OS 하드웨어 CSPRNG(crypto.getRandomValues) ⊕ NIST 512bit XOR 하이브리드 난수
    ├── analytics/
    │   ├── frequency.ts            # 기간별 번호 출현 횟수, 확률(%), 편차(%p), Z-score, 미출현 회차
    │   ├── convergence.ts          # 윈도우별 실제 오차(MAD) vs 이론 오차, W* 및 평균 복귀 소요 회차 산출
    │   ├── personalLuck.ts         # 사용자 1·2차 직감 픽 이력 vs 실제 당첨번호 자동 채점·성향 통계
    │   └── backtest.ts             # 미래 데이터 누수 없는(Strictly Causal) 워킹 포워드 백테스트
    ├── algorithms/
    │   ├── normalize.ts            # 0~100 점수 정규화
    │   ├── meanReversion.ts        # ① 평균 수렴 회귀 (수렴창 W* 내 결손도 + 복귀 임박도)
    │   ├── gapHazard.ts            # ② 오래 안 나온 번호 (미출현 간격 분포 기반 출현 위험률)
    │   ├── emaMomentum.ts          # ③ 최근 자주 나온 번호 (반감기 기반 EMA 추세)
    │   ├── markovSynergy.ts        # ④ 직전 회차 연관 번호 (1차 마르코프 전이행렬 + 동반출현 Lift)
    │   ├── personalCondenser.ts    # ⑤ 내 직감 번호 집중 분석
    │   ├── registry.ts             # 플러그인 레지스트리, 기본 프리셋 4종, evaluateComposite
    │   └── ticketGenerator.ts      # 커버링 분할, 5,000원 용지별 세트 배분, 용지별 전략 평가 적용, 조합 필터
    ├── components/
    │   ├── LottoBall.tsx
    │   ├── FrequencyBarChart.tsx
    │   ├── ConvergenceCurveChart.tsx
    │   ├── HistoryTab.tsx          # 정보 확인 > 당첨 번호 이력
    │   ├── ConvergenceTab.tsx      # 정보 확인 > 확률 · 수렴 주기 분석
    │   ├── PersonalLuckTab.tsx     # 정보 확인 > 내 직감 적중 통계
    │   ├── PredictorTab.tsx        # 번호 뽑기 4단계 위자드
    │   ├── BacktestTab.tsx         # 결과 > 과거 모의실험 (백테스트)
    │   └── SavedTab.tsx            # 결과 > 내 저장 번호 & 채점
    └── __tests__/
        └── algorithms.test.ts      # 단위 테스트 9종
```

---

## 4. 핵심 설계 결정 및 상세 구현 내용

### 4.1 동행복권 API 및 로컬 캐시 (`server/lottoService.mjs`)
* 구형 `common.do?method=getLottoNumber` 대신 개편된 엔드포인트를 사용합니다:
  * `GET https://www.dhlottery.co.kr/lt645/selectPstLt645Info.do?srchLtEpsd=all&_={timestamp}`
* `User-Agent`, `Referer: https://www.dhlottery.co.kr/lt645/result` 헤더를 포함해 서버 측에서 호출함으로써 브라우저 CORS 문제를 회피합니다.
* 전체 조회 실패 시 마지막 저장 회차 + 1부터 개별 회차 증분 조회를 시도하며, 최초 캐시 없이 네트워크가 차단된 경우에만 결정론적 시드(`source: "fallback-seed"`)로 폴백합니다.

### 4.2 진성 하이브리드 보안 난수 (`src/utils/secureRng.ts`, `server/entropyService.mjs`)
* 고정 시드·`Math.random()`·LCG를 실제 UI 추천에서 제거했습니다.
* `GET /api/entropy`가 키가 필요 없는 **미국 NIST Randomness Beacon v2.0**(`https://beacon.nist.gov/beacon/2.0/pulse/last`, 512비트 물리 펄스, 55초 TTL 캐시)을 받아오고, 매 번호 생성마다 **OS 하드웨어 CSPRNG(`crypto.getRandomValues`)와 XOR 결합**합니다.
* 같은 60초 안에 여러 번 뽑아도 매번 독립적인 난수가 생성되며, 오프라인·지연(2.5초 초과) 시 자동으로 로컬 OS 하드웨어 난수로 폴백합니다.
* 단위 테스트와 백테스트는 결과 재현 및 공정한 검증을 위해 `seed` 옵션이 명시된 경우에만 결정론적 시드 PRNG를 사용합니다.

### 4.3 UI 메뉴 구조 및 4단계 번호 뽑기 흐름
* **상단 3대 메뉴 → 좌측 하위 사이드바:**
  * `정보 확인`: 확률·수렴 주기 분석 / 당첨 번호 이력 / 내 직감 적중 통계
  * `번호 뽑기` (기본 시작):
    1. **1단계 · 구매 계획:** 총 구매 금액(`5,000원 ~ 50,000원`), 같은 번호로 살 게임 수(`1~5`), 세트 수 설정
    2. **2단계 · 전략 · 알고리즘 선택:** 기본 프리셋 4종, 5종 가중치 슬라이더, **사용자 정의 프리셋 추가/삭제**, **5,000원 용지별 개별 전략 지정**, 접이식 고급 설정(수렴 윈도우, 추세 반감기, 조합 필터)
    3. **3단계 · 내 직감 마킹 (선택):** 실제 동행복권 로또 6/45 **7×7 OMR 용지** GUI (`1차 직감 픽(A)` 최대 6개 / `2차 후보 픽(B)` 최대 6개 / `제외수` 최대 20개 — 각 탭 선택 상태 완전 독립 분리) + `1차/2차 예상 적중 개수` 설정 + `2단계 내 직감 비중` 배지 표시
    4. **4단계 · 최종 추천 번호:** 5,000원 용지(`A~E`줄) 단위로 **가로 2열 콤팩트 그리드** 출력, 용지별 전략 배지, 용지별 클립보드 복사, **`이 번호 저장하기`** (저장 시 `savedTickets` 보관과 동시에 3단계에 입력한 1·2차 직감 번호를 `manualPickHistory`에 자동 기록)
  * `결과`: 내 저장 번호 & 채점(추첨 완료 회차 자동 등수 채점) / 과거 모의실험(백테스트 — 직감 입력과 무관하게 1~4번 통계 알고리즘 가중치만 순수 검증)

### 4.4 PC 단독 창 런처 (`server/index.mjs`, `LottoPGC.vbs`)
* 실행 시 주 모니터 작업 영역(`System.Windows.Forms.Screen.PrimaryScreen.WorkingArea`)을 읽어 최대 **`1160 × 820`** 비율로 **화면 정중앙**에 앱 창을 엽니다.
* 기존 브라우저 프로필의 이전 창 크기 캐시 간섭을 막기 위해 `data/.app-profile`을 분리하고 실행 직전 `window_placement`를 초기화합니다.
* `--auto-exit` 실행 시 클라이언트 3초 하트비트(`/api/heartbeat`)가 12초 이상 끊기면 서버가 자동 종료됩니다.

---

## 5. 실행 · 동기화 · 빌드 · 테스트 명령어

* **의존성 설치:** `npm.cmd install` *(폴더 이동 후 필요 시)*
* **동행복권 전체 실데이터 동기화:** `npm.cmd run sync` (`node scripts/sync-draws.mjs`)
* **개발 서버 실행:** `npm.cmd run dev` (`http://127.0.0.1:5173`)
* **단위 테스트 (9개 테스트):** `npm.cmd test` (`vitest run`)
* **타입 체크 및 프로덕션 빌드:** `npm.cmd run build` (`tsc --noEmit && vite build` → `dist/`)
* **단독 데스크톱 창 실행:** `LottoPGC.vbs` 더블클릭 또는 `start_lotto.cmd` 또는 `npm.cmd start`

---

## 6. 향후 확장 로드맵 (논의된 방향)

1. **PHP 웹 서버 배포:** 모든 분석·예측·UI 로직이 `dist/` 정적 번들에 있으므로, Node 백엔드(`server/apiMiddleware.mjs`)의 4개 API(`/api/draws`, `/api/sync`, `/api/entropy`, `/api/user-state`)만 PHP(`api.php` + `.htaccess`) 프록시로 대체하면 Apache/Nginx PHP 서버에 그대로 배포 가능(다중 사용자 공개 시 사용자 상태는 `localStorage` 분리 권장).
2. **Tauri v2 단독 `.exe` 패키징:** 현재 `React + TypeScript + Vite` 프론트엔드를 수정 없이 Tauri v2 껍데기로 감싸 초경량 `.exe` 생성 가능(최초 1회 Rust + VS C++ Build Tools 필요).
3. **Android(AOS) 모바일 앱:** 동일 React + Vite 코드베이스를 Capacitor 또는 Tauri v2 Mobile로 패키징 가능(`crypto.getRandomValues` + NIST 비콘 하이브리드 난수 그대로 동작).
4. **알고리즘 지속 추가:** `src/algorithms/`에 `LottoPredictor` 구현 파일을 추가하고 `src/algorithms/registry.ts` 배열에 등록하면 UI 슬라이더와 백테스트에 자동 반영됩니다.
