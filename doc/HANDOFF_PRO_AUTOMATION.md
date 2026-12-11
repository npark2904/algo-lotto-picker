# 개발 인계: 분산 배치 · 3·4단계 통합 · PRO 자동화

작성일 2026-12-11. 이 문서는 `doc/HANDOFF_COVERAGE_AND_BUGFIX.md`를 대체한다. 두 문서가 다르면 이 문서를 따른다.

구현자는 이 문서와 여기서 가리키는 코드만 보고 작업할 수 있어야 한다. 줄 번호는 작성일 기준이므로, 어긋나면 함수 이름으로 찾는다.

---

## 0. 한눈에 보기

- **목표 지표**: 최근 30회차 백테스트에서 "5등 이상이 1게임이라도 나온 회차 수"(이하 **당첨 회차 수**)를 최대화한다.
- **핵심 변경 1 — 분산 배치**: 전략 점수 상위 V개 번호(풀) 안에서, 게임끼리 번호가 최대한 겹치지 않게 조합을 만든다. 실험상 30게임 기준 당첨 회차 확률이 현행 11~14%에서 52~59%로 오른다(6절).
- **핵심 변경 2 — 3·4단계 통합**: 마법사를 5단계에서 4단계로 줄이고, 백테스트를 "실제 구매 계획 기준" 하나로 합친다.
- **핵심 변경 3 — PRO 자동화**: 모든 설정은 누구나 수동으로 할 수 있고, PRO는 같은 설정을 자동으로 찾아 넣어 준다(2절).
- **작업 순서**: Phase 1 엔진 → 2 버그 → 3 마법사 통합과 수동 도구 → 4 PRO 자동화 → 5 새 알고리즘과 자동 적응 → 6 문서. 한 세션에 한 Phase만 한다(9절).

### 용어

| 용어 | 뜻 |
|---|---|
| 게임 | 번호 6개 한 줄 |
| 고유 게임 수 | 번호가 서로 다른 게임의 수. 한 용지 안에서 같은 그룹 문자(A·A)는 같은 번호이므로 1개로 센다 |
| 당첨 회차 | 5등 이상(3개 이상 일치)이 1게임이라도 나온 회차 |
| 회차 당첨 확률 | 추첨이 완전 무작위일 때, 주어진 게임 묶음으로 그 회차가 당첨 회차가 될 확률 |
| 풀 크기 V | 전략 점수 상위 몇 개 번호까지 조합에 쓸지(15~45) |
| 분산 배치 | 풀 안에서 겹침을 최소화해 조합을 만드는 새 방식 |
| 집중 배치 | 점수 합이 높은 조합부터 고르는 현행 방식 |

---

## 1. 지켜야 할 규칙

1. `src/p720/`(연금복권)는 수정하지 않는다. 아래 공유 파일은 p720이 직접 import하므로, 기존 export의 시그니처와 동작을 바꾸지 말고 **선택적 인자나 새 export를 추가**하는 방식으로만 고친다.
   - `src/components/RatioOptimizerModal.tsx`, `StrategyOptimizerModal.tsx`, `OptimizerScopeFields.tsx`, `NumericInput.tsx`
   - `src/utils/backNavigation.ts`, `secureRng.ts`, `optimizerTiming.ts`
   - `src/workers/optimizerWorkerClient.ts`, `src/analytics/ratioOptimizer.ts`, `src/services/authClient.ts`
2. 백테스트의 인과 구조를 유지한다. t회차 예측에는 t-1회차까지의 데이터만 쓴다(`src/analytics/backtest.ts`의 `history = sorted.slice(0, idx)`).
3. 저장된 사용자 상태에 새 필드가 없어도 앱이 깨지지 않아야 한다. 새 필드는 모두 선택적으로 두고 읽을 때 기본값을 채운다.
4. 수정 후 아래 4종이 모두 통과해야 한다. PowerShell에서는 `&&`를 쓸 수 없으므로 하나씩 실행한다.
   - `npm.cmd test -- --run`
   - `npm.cmd run build`
   - `npm.cmd run build:720pgc`
   - `npm.cmd run verify` (PATH에 `sqlite3`가 있어야 한다. PHP 파일은 PHP 7.0 문법만 허용된다: `fn()`, `str_contains`, `??=` 등 금지)
5. 화면 문구에 "정확도 향상", "당첨 보장", "회수율 상승"을 쓰지 않는다. 자동 기능은 "과거 구간에서 성적이 좋았던 설정을 찾는다"고만 말한다.
6. `.env`는 열지 않는다. 커밋·푸시·FTP 배포는 사용자가 요청할 때만 한다.
7. 테스트는 `src/__tests__/*.test.ts`에만 둔다(`vitest.config.ts`가 `.test.ts`만 포함, node 환경, 컴포넌트 테스트 없음).

---

## 2. 제품 설계: 수동과 PRO 자동의 짝

원칙은 세 가지다.

- 결과에 영향을 주는 모든 설정은 무료 사용자가 직접 조작할 수 있다.
- PRO 기능은 그 설정값을 **자동으로 찾아서 넣어 주는 것**뿐이다. PRO만 쓸 수 있는 엔진이나 알고리즘은 없다.
- PRO가 찾은 값은 화면의 수동 컨트롤에 그대로 반영되어, 사용자가 확인하고 다시 손댈 수 있다.

| 설정 대상 | 무료(수동) | PRO(자동) | 구현 Phase |
|---|---|---|---|
| 번호 배치(풀 크기) | 풀 크기 슬라이더를 움직이며 "회차 당첨 확률" 지표를 본다 | **자동 배치 맞춤**: 게임 수·고정수·제외수·필터를 반영해 풀 크기를 계산해 넣는다 | 수동 3 / 자동 4 |
| 점수 전략 비율 | 프리셋 선택, 슬라이더 조정, 백테스트 실행, 비교 목록에 담아 직접 비교 | **자동 전략 찾기**: 비율 후보를 자동 탐색하고 분리된 구간에서 검증한 뒤 적용한다(기존 "AI 최적 비율 찾기" 개편) | 수동 3 / 자동 4 |
| 용지별 전략 | 용지마다 전략 드롭다운으로 지정 | **자동 용지별 배분**: 용지별 전략 조합을 탐색해 적용한다(기존 "AI 최적 조합 찾기" 개편) | 4 |
| 최근 성적 반영 | 알고리즘 성적표를 보고 슬라이더를 직접 맞춘다 | **성적표대로 맞추기**(한 번 적용)와 **매주 자동 적응**(회차마다 다시 계산) | 5 |
| 전체 | 2~3단계를 직접 진행 | **원클릭 자동 설정**: 배치 맞춤 → 프리셋 비교 → 검증 → 적용을 한 번에 실행 | 4 |

### PRO 버튼 노출 방식

- 현재는 `isPremium`이 아니면 버튼이 아예 보이지 않는다(`BacktestTab.tsx:494`).
- 바꿀 동작: 비PRO에게도 버튼을 잠금 표시로 보여 준다. 누르면 "PRO 전용 자동 기능입니다. 같은 설정을 ○○에서 직접 할 수 있습니다."라는 안내만 띄운다. 결제나 가입 링크는 넣지 않는다(이 저장소에 PRO 전환 경로가 없다).
- 공용 컴포넌트 `ProActionButton`(`src/components/ProActionButton.tsx`, 신규)을 만들어 5개 자동 기능이 모두 쓴다. props: `label`, `isPremium`, `onClick`, `manualHint`(잠금 안내에 들어갈 수동 방법 한 줄), `title?`.
- PRO 판정은 지금처럼 화면 노출 수준에서만 한다(`authUser.isPremium`, 서버 강제 없음). 이번 작업에서 서버 강제는 추가하지 않는다.

### 통합 후 마법사(4단계)

1. 불운 역전 마킹(선택) — 변경 없음
2. 구매 계획 — 변경 없음(용지·줄·그룹 구성)
3. **전략·검증** — 기존 3단계와 4단계를 합친다
4. 최종 추천 번호 — 기존 5단계

통합된 3단계는 위에서 아래로 다음 카드로 구성한다.

| 카드 | 내용 | PRO 버튼 |
|---|---|---|
| 자동 설정 | 한 줄 설명과 버튼 하나 | 원클릭 자동 설정 |
| 점수 전략 | 참고 기간, 프리셋, 알고리즘 슬라이더, 고급 설정(기존 3단계 UI 그대로). Phase 5에서 성적표 추가 | 자동 전략 찾기, (Phase 5) 성적표대로 맞추기 · 매주 자동 적응 |
| 번호 배치 | 방식(분산/집중), 풀 크기 슬라이더, 회차 당첨 확률 지표 | 자동 배치 맞춤 |
| 용지별 설정 | 용지별 전략, 고정수·제외수, 같은 번호 허용(기존 4단계의 `BacktestTab.tsx:310-405`). 기본은 접힘 | 자동 용지별 배분 |
| 검증 | 회차 수 선택, 실행, 결과 요약, 비교 목록, 상세 보기 | — |

---

## 3. Phase 1 — 분산 배치 엔진과 당첨 회차 지표

화면은 건드리지 않고 엔진과 테스트만 만든다.

### 3.1 타입 (`src/types/lotto.ts`)

```ts
export type ArrangementMode = 'spread' | 'concentrated';
export interface ArrangementConfig {
  mode: ArrangementMode;
  poolSize: number;   // 15~45, spread에서만 사용
  auto?: boolean;     // PRO "자동 배치 맞춤 유지" 여부(Phase 4). 엔진은 읽지 않는다
}
export interface PurchasePlan {
  slips: SlipPlan[];
  arrangement?: ArrangementConfig;   // 없으면 엔진은 concentrated로 동작
}
```

`BacktestRoundDetail`에 `winCount: number`(그 회차의 5등 이상 게임 수)와 `nullHitProb?: number`를 추가한다. `BacktestResult`에 아래를 추가한다.

```ts
hitRounds: number;                 // 당첨 회차 수
expectedWinsRandom: number;        // totalGames × 194130/8145060
nullStats?: {                      // computeNullStats 옵션이 켜졌을 때만
  expectedHitRounds: number;       // Σ 회차별 nullHitProb
  percentile: number;              // 0~1. P(X < hitRounds) + 0.5·P(X = hitRounds)
};
```

### 3.2 정규화와 기본값 (`src/utils/purchasePlan.ts`)

- `normalizePurchasePlan`은 `arrangement`가 유효하면 보존하고(`mode` 검사, `poolSize`는 15~45 정수로 클램프), 없으면 **넣지 않는다**. 이 함수는 `generateTickets`(`ticketGenerator.ts:550`)와 백테스트(`backtest.ts:147`) 안에서도 불리므로, 여기서 기본값을 채우면 기존 테스트의 배치 방식이 전부 바뀐다.
- 새 함수 `ensureArrangement(plan): PurchasePlan`을 추가한다. `arrangement`가 없을 때만 `{ mode: 'spread', poolSize: recommendedPoolSize(고유 게임 수), auto: false }`를 채운다. 호출 위치는 App 수준뿐이다: `createDefaultUserState`(`App.tsx:135`)와 `applyLoadedUserState`(`App.tsx:239`).
- 새 함수 `countDistinctGames(plan): number` — 용지별 고유 그룹 수의 합.
- 새 함수 `recommendedPoolSize(distinctGames): number` — 아래 표. 근거는 6절의 실험(최대치의 90% 이상을 유지하는 가장 작은 풀).

| 고유 게임 수 | 권장 풀 크기 |
|---|---|
| 1~5 | 18 |
| 6~15 | 28 |
| 16~25 | 32 |
| 26~40 | 36 |
| 41 이상 | 40 |

### 3.3 서버 정규화 (필드 유실 버그 포함)

서버 두 곳의 구매 계획 정규화가 용지의 `fixedNumbers`, `excludedNumbers`, `allowSameNumbersWithOtherSets`를 버리고 있다. 저장 후 새로고침하면 고정수·제외수가 사라지는 기존 버그다. `arrangement`도 같은 이유로 버려지므로 함께 고친다.

- `php/lotto/api/lib/LottoService.php:567-607` `lotto_normalize_purchase_plan`
- `server/lottoService.mjs:464-554` `normalizePurchasePlan`

두 곳 모두 다음을 보존한다. 검증 규칙은 클라이언트 `createSlipPlan`(`purchasePlan.ts:176`)과 같게 한다.

- 용지: `fixedNumbers`(1~45 정수, 중복 제거, 최대 5개), `excludedNumbers`(최대 20개, 고정수와 겹치면 제외), `allowSameNumbersWithOtherSets`(불리언)
- 계획: `arrangement`(`mode`는 두 값 중 하나, `poolSize`는 15~45 정수, `auto`는 불리언)

DB 스키마는 바꾸지 않는다(`purchase_plan_json` 한 컬럼에 그대로 들어간다).

### 3.4 분산 배치 함수 (`src/algorithms/spreadArrangement.ts`, 신규)

참조 구현은 `scripts/research/lotto_research.ts`의 `spreadTickets`와 `violCount`다. 실험 수치는 이 구현으로 얻었으므로 목적 함수와 상수를 그대로 옮긴다. 단, 참조 구현의 번호별 가중치 `w`는 쓰지 않는다(모두 1). 가중치를 주면 당첨 회차 확률이 크게 떨어지는 것을 실험으로 확인했다(6절).

동작:

1. 상태: `cov`(이미 덮은 3개 묶음), `pairCnt`(쌍 사용 횟수), `useCnt`(번호 사용 횟수), `usedKeys`(이미 만든 조합).
2. 게임 하나를 만들 때:
   - 초기 조합: 풀에서 `1 / (1 + useCnt)^2`에 비례한 확률로 뽑는다(고정수는 먼저 넣는다).
   - 목적 함수: `새로 덮는 3개 묶음 수 − 0.5 × Σ 쌍 재사용 횟수 − 0.05 × Σ 번호 재사용 횟수`.
   - 개선: 고정수가 아닌 자리 하나를 풀의 다른 번호로 바꾸는 이동 중, (제약 위반 수, 목적 함수) 사전식으로 가장 좋은 것을 고른다. 최대 30회 반복하고 개선이 없으면 멈춘다.
   - 재시작 2회 중 가장 좋은 조합을 채택한다. 제약 위반이 남으면 재시작을 최대 4회 더 한다(참조 구현에서는 환경 변수 `EXTRA_RESTARTS=4`). 그래도 남으면 그대로 채택한다. 추가 재시작이 없으면 풀 45에서도 가끔 위반이 1건 남는다.
3. 제약 위반 수에는 조합 필터 6개 항목(`passesCombinationFilter`와 같은 기준), 불운 역전 쿼터(`PersonalQuota`의 A·B 최소·최대 개수), 중복 조합(`usedKeys`에 있으면 +10)을 넣는다.
4. 난수는 시드 고정 생성기(참조 구현의 `rngOf`)만 쓴다. 같은 입력과 같은 시드면 항상 같은 결과가 나와야 한다.

### 3.5 `generateTickets` 연결 (`src/algorithms/ticketGenerator.ts:549-707`)

plan 경로에서 용지마다 `findTopCombinationsDeterministic`을 부르는 부분(`:610`)을 "용지의 그룹 수만큼 조합을 고르는 함수" 하나로 뽑아낸다. 이 함수가 `plan.arrangement`를 보고 분기한다.

- `arrangement`가 없거나 `mode === 'concentrated'`: 현행 코드 그대로.
- `mode === 'spread'`:
  - 용지의 풀 = `sortedPool`(제외수가 빠지고 점수순으로 정렬된 배열, `:579`)의 앞 `poolSize`개. 고정수는 풀과 무관하게 항상 포함한다.
  - 불운 역전 쿼터가 켜진 용지(`personalQuota`가 있는 경우)는 마킹 번호(A·B 중 제외수가 아닌 것)를 풀에 추가한다. 풀에 없으면 쿼터를 채울 수 없다.
  - 풀이 6개보다 작으면 `sortedPool` 전체로 넓힌다.
  - 분산 상태(`cov`, `pairCnt`, `useCnt`)는 용지 사이에 공유한다. `allowSameNumbersWithOtherSets`가 켜진 용지는 `usedKeys`와 분산 상태를 따로 새로 만들어 쓴다(현행 `slipTakenKeys` 규칙과 같은 취지).
  - 그룹 → 조합 대응, 같은 그룹 반복, `sources`·`setLabel`·`strategyLabel` 채우기는 현행 코드를 그대로 쓴다. `summary`는 `분산 배치 · 상위 ${poolSize}개`로 시작하게 한다.
- `GenerateTicketsOptions`에 `arrangementSeed?: number`를 추가한다. 용지별 시드는 `arrangementSeed`와 용지 번호로 만든다. 값이 없으면 0으로 본다.

이 뽑아낸 함수는 Phase 4에서 최적화기도 호출한다. export해 둔다.

### 3.6 회차 당첨 확률 (`src/analytics/roundHitProbability.ts`, 신규)

- `estimateRoundHitProbability(tickets: number[][], samples = 20000, seed = 1): number` — 무작위 추첨을 `samples`번 만들어 3개 이상 일치 게임이 하나라도 있는 비율을 돌려준다. 참조 구현은 `nullHitProb`.
- `poissonBinomialPercentile(probs: number[], observed: number): { expected: number; percentile: number }` — 회차별 확률이 `probs`일 때 당첨 회차 수의 분포를 동적 계획법으로 구하고 `P(X < observed) + 0.5·P(X = observed)`를 돌려준다.

### 3.7 백테스트 (`src/analytics/backtest.ts`)

- `stepBacktestRound`(`:223`)가 `generateTickets`에 `arrangementSeed: target.round`를 넘긴다. 계획의 `arrangement`는 `normalizePurchasePlan`을 거쳐 그대로 전달된다.
- 회차별 `winCount`, 결과의 `hitRounds`와 `expectedWinsRandom`을 채운다.
- `BacktestOptions`에 `computeNullStats?: boolean`(기본 false)을 추가한다. 켜지면 회차마다 `estimateRoundHitProbability(그 회차의 고유 게임들, 2000, target.round)`를 계산해 `nullHitProb`와 `nullStats`를 채운다. 최적화기 내부 반복에서는 끈다.

### 3.8 테스트와 완료 기준 (`src/__tests__/spreadArrangement.test.ts`, 신규)

수치 기준은 6절 실험값보다 여유를 둔 값이다.

1. 무작위 점수, 고유 30게임, 풀 45: 회차 당첨 확률 ≥ 55% (실험 58.7%). 사용 번호 45개. 중복 조합 0.
2. 무작위 점수, 고유 10게임, 풀 45: ≥ 21.5% (실험 23.0%).
3. 무작위 점수, 고유 5게임, 풀 18: ≥ 10% (실험 10.9%). 사용 번호 ≤ 18개.
4. 같은 점수로 집중 배치 30게임: ≤ 20% (실험 11~14%). 분산이 집중의 2배 이상.
5. 기본 필터에서 풀 ≥ 18, 고유 게임 ≤ 50이면 필터 위반 0 (실험: 추가 재시작 4회 조건에서 전체 위반은 풀 15 · 25게임의 1건뿐).
6. 고정수는 그 용지의 모든 게임에 들어가고, 제외수는 하나도 없다.
7. 같은 시드면 결과가 같고, 시드가 다르면 다르다.
8. `arrangement`가 없는 계획은 기존과 같은 조합을 낸다(기존 테스트가 수정 없이 통과).
9. 실데이터(`data/lotto_draws.json`) 최근 200회차, 균형 복합 전략, 용지 6장 × 서로 다른 그룹 5개(고유 30게임), 분산·풀 45: 당첨 회차 비율 ≥ 45% (실험 56%). 같은 조건의 집중 배치: ≤ 25% (실험 14%).
10. 100회차 × 30게임 분산 백테스트가 5초 안에 끝난다(`computeNullStats` 꺼짐).
11. `normalizePurchasePlan`이 `arrangement`를 보존·클램프하고, 없으면 추가하지 않는다. `ensureArrangement`는 없을 때만 채운다.

---

## 4. Phase 2 — 버그 수정

### B1. 참고 기간이 알고리즘 1개에만 반영됨

현재 `emaMomentum`만 `ctx.filteredDraws`를 쓰고 나머지는 `ctx.allDraws`를 쓴다. 화면의 기간 버튼 5개가 대부분 아무 효과가 없다.

- `LottoPredictor`(`types/lotto.ts:162`)에 선택 필드를 추가한다: `periodUsage?: { kind: 'window'; minRounds: number } | { kind: 'full' }`.
- 공용 헬퍼 `resolveLearningDraws(ctx, minRounds)`를 만든다. `allDraws`의 마지막 `max(filteredDraws.length, minRounds)`회를 돌려준다. `filteredDraws`가 비었으면 `allDraws` 전체.
- 알고리즘별 처리:

| 알고리즘 | periodUsage | 바꿀 내용 |
|---|---|---|
| emaMomentum | window, 최소 13회 | 현행 유지(헬퍼로 교체만) |
| gapHazard | window, 최소 156회 | 간격 분포(`gaps`)는 학습 구간에서만 모은다. "현재 미출현 회차 수"는 전체 이력으로 계산한다 |
| markovSynergy | window, 최소 156회 | 전이 횟수 집계를 학습 구간으로 제한한다 |
| meanReversion | full | 변경 없음. 자체 수렴 주기(W*)와 고급 설정의 창 크기를 쓴다 |
| hurstSpectral | full | 변경 없음 |
| personalCondenser | full | 변경 없음 |

- 화면: 3단계 알고리즘 목록의 각 행에 작은 표시를 붙인다. "참고 기간 적용", "참고 기간 적용(최소 156회)", "전체 이력 사용" 중 하나.
- 기존 테스트 중 gapHazard·markovSynergy의 특정 점수를 고정한 것이 있으면 새 동작에 맞게 기대값을 갱신한다.

### B2. 자동 탐색 결과를 "적용"하면 다른 구간으로 다시 계산됨

`BacktestTab.tsx`에서 검증은 `valEndRound`로 자른 데이터로 하는데(`:978-982`, `:1159-1163`), 적용은 최신 회차 기준으로 다시 실행한다(`onApplyCombo :1031`, `onApplyRatio :1201`). 검증 캐시 키에도 종료 회차가 없다(`:1012`, `:1182`).

- 캐시 키를 `${idx}:${validationRounds}:${valEndRound ?? latestRound}`로 바꾼다.
- 모달의 `onApplyRatio`와 `onApplyCombo`에 **마지막 선택 인자** `valEndRound?: number`를 추가한다(공유 파일이므로 기존 인자 순서는 유지).
- `handleRun`(`:228`)에 `endRound?: number`를 추가한다. 주어지면 `allDraws`를 그 회차까지로 잘라 실행한다.
- 결과 영역에 "검증 구간 a~b회" 표시와 "최신 회차 기준으로 다시 실행" 버튼을 둔다.
- 완료 기준: 모달에서 본 검증 수치와 적용 직후 화면의 수치가 같다.

### B3. 3단계와 4단계의 결과 불일치

3단계 백테스트가 구매 계획을 무시해서 생긴다(`BacktestTab.tsx:260`). Phase 3의 통합으로 해결된다. 여기서는 손대지 않는다.

### B5. "상위 15개 적중" 지표가 첫 용지 전략만 반영

`backtest.ts:315`가 `slipEvaluations[0]`만 쓴다.

- `top15PoolHits`를 "용지별 자기 전략의 상위 15개 적중 수를 용지의 고유 게임 수로 가중 평균한 값"으로 바꾼다. 전략이 하나뿐이면 기존 값과 같다.
- `top15Numbers`는 첫 용지 것을 유지하되, 용지 전략이 둘 이상이면 화면 팝오버에 "첫 용지 전략 기준"이라고 적는다.

### B6. 마킹이 없을 때 백테스트와 실제 번호 생성의 규칙이 다름

실제 생성은 마킹이 없으면 불운 역전을 뺀다(`App.tsx:633` `stripPersonalCondenser`). 백테스트는 회차별 무작위 번호를 마킹으로 넣는다(`backtest.ts:247` `createRoundRandomPersonalInput`, 안내 문구 `BacktestTab.tsx:553`). 의도된 동작이었지만, 검증과 실제가 같은 규칙을 쓰도록 맞춘다.

- 그 회차에 쓸 마킹이 없으면(현재 마킹도 없고 `manualPickHistory`에도 없으면) 불운 역전을 빼고 평가한다.
- 안내 문구를 "마킹한 번호가 없어 불운 역전 알고리즘을 빼고 모의실험합니다."로 바꾼다.
- 무작위 마킹에 기대던 테스트는 새 동작에 맞게 고친다. `createRoundRandomPersonalInput`은 다른 곳에서 쓰지 않으면 삭제한다.

### B7. 기본값 불일치

`markovBlend` 기본값이 `App.tsx:123`은 0.7, `purchasePlan.ts:229`는 0.5다. `DEFAULT_PARAMS`를 한 곳(`src/algorithms/registry.ts` 또는 새 `src/utils/defaults.ts`)에 두고 양쪽이 import하게 한다. 값은 0.7.

### Phase 2 완료 기준

- B1: 기간을 3m과 all로 바꿨을 때 gapHazard·markovSynergy 점수가 달라지고, meanReversion·hurstSpectral 점수는 같다는 테스트.
- B5·B6: 각각 단위 테스트 1개 이상.
- 서버 필드(3.3)는 Phase 1에서 끝냈어야 한다. 안 됐으면 여기서 마무리한다.

---

## 5. Phase 3 — 마법사 통합과 수동 도구

### 5.1 단계 통합

- `PredictStep`(`PredictorTab.tsx:81`)을 `1 | 2 | 3 | 4`로 바꾼다. `predictStep`은 저장되지 않으므로 이전 처리가 필요 없다.
- 단계 칩(`PredictorTab.tsx:582-621`), 이전·다음 버튼, `MobileStepNavigator`, 단계 번호가 들어간 문구("4단계: 전략 적용 및 검증" 등)를 모두 고친다.
- `BacktestTab`의 `mode` prop을 없앤다. 백테스트는 항상 실제 구매 계획으로 실행한다(`purchasePlan: { slips: effectiveSlips, arrangement }`). 회차당 게임 수 선택(`:474-483`)은 삭제한다.
- 기존 3단계의 설정 UI(`PredictorTab.tsx:838-1144`)와 기존 4단계의 용지별 설정 UI(`BacktestTab.tsx:310-405`)를 2절의 카드 순서로 한 화면에 배치한다. 컴포넌트를 어떻게 나눌지는 구현자가 정하되, 파일 하나가 지금보다 커지지 않게 카드 단위로 분리한다.
- 두 PRO 버튼(`BacktestTab.tsx:494-519`)은 이 Phase에서는 위치만 옮긴다(자동 전략 찾기 → 점수 전략 카드, 자동 용지별 배분 → 용지별 설정 카드). 이름 변경과 잠금 표시는 Phase 4.

### 5.2 번호 배치 카드

- 방식 토글: "분산 배치(권장)" / "집중 배치". 집중을 고르면 풀 크기 슬라이더를 숨긴다.
- 풀 크기 슬라이더: 15~45, 1단위. 옆에 "권장 N" 표시(`recommendedPoolSize`).
- 설명 한 줄: "전략 점수 상위 V개 번호만 써서, 게임끼리 번호가 겹치지 않게 나눕니다. 풀이 작을수록 전략을 강하게 따르고, 클수록 당첨이 여러 회차에 고르게 퍼집니다."
- 지표: 현재 최종 번호(`tickets` props)의 고유 게임들로 `estimateRoundHitProbability`를 계산해 보여 준다. 입력이 바뀌면 300ms 뒤에 다시 계산한다. 계산은 `generateTickets`를 부르는 `App.tsx:803` 근처에서 하고 결과를 props로 내려 준다.
  - 문구: "추첨이 무작위일 때, 한 회차에 5등 이상이 1게임이라도 나올 확률: 약 52%"
  - 보조 문구: "같은 게임 수로 낼 수 있는 최대치의 약 89%" — 최대치는 풀 45 분산 배치로 같은 계획을 한 번 더 만들어 계산한다.
- 값은 `purchasePlan.arrangement`에 저장한다(`onChangePurchasePlan`).

### 5.3 검증 카드

- 요약 카드의 첫 항목을 "당첨 회차 a / R회"(`hitRounds`)로 한다. 그 아래에 "무작위 추첨 기준 기대 b회 · 상위 c%"를 붙인다. b는 `nullStats.expectedHitRounds`, c는 `round(100 × (1 − nullStats.percentile))`을 1~99로 자른 값이다. 화면에서 실행하는 백테스트는 `computeNullStats: true`로 돌린다.
- 기존 항목(총 당첨 횟수, 금액, 등수별 횟수)은 유지한다. 총 당첨 횟수 옆에 "무작위 기대 d회"(`expectedWinsRandom`)를 붙인다.
- 회차별 표에 "당첨 게임 수"(`winCount`) 열을 추가한다.
- **비교 목록**(수동 사용자가 설정을 비교하는 도구, 저장하지 않는 화면 상태):
  - 백테스트가 끝나면 "비교에 담기" 버튼이 나온다. 최대 8개.
  - 항목: 이름(전략 라벨 + "분산 32" 같은 배치 요약), 구간, 당첨 회차 수, 총 당첨 횟수, 상위 %.
  - 항목마다 "이 설정 적용"(가중치·활성 여부·프리셋·배치·용지별 전략을 그때 값으로 되돌림)과 삭제 버튼.

### 5.4 최종 번호 단계

- "다시 섞기" 버튼을 추가한다(분산 배치일 때만). 누를 때마다 `arrangementSeed`를 바꿔 다른 배치를 보여 준다. 시드는 `nextRound × 1000 + 누른 횟수`이고, 누른 횟수는 저장하지 않는 화면 상태다. `App.tsx:803`의 `generateTickets` 호출에 넘긴다.
- 게임 설명 문구가 "최고점 조합"으로 고정돼 있으면 배치 방식에 맞게 바꾼다.

### Phase 3 완료 기준

- 4단계 흐름이 데스크톱과 모바일에서 끝까지 동작한다(`npm.cmd run dev`로 직접 확인).
- 같은 설정이면 검증 카드의 결과와 `runWalkForwardBacktest`를 직접 부른 결과가 같다.
- 구매 계획의 게임 수를 바꾸면 지표가 다시 계산된다.
- 새로고침 후에도 배치 설정, 고정수, 제외수가 남아 있다(개발 서버 기준).

---

## 6. 근거 수치 (구현 판단에 필요한 것만)

실험 스크립트와 결과 원본은 `scripts/research/`에 있다. 실행 방법은 스크립트 첫머리 주석에 있다.

- `lotto_research.ts` — 실험 스크립트이자 분산 배치·새 알고리즘의 참조 구현
- `research_report_1253.txt` — 예측 방법 22종과 배치 방식 비교(1~1,253회)
- `research_report_arrangement_grid.txt` — 게임 수 × 풀 크기 표(아래 표의 출처)
- `research_report_arrangement_grid_extra4.txt` — 같은 표를 추가 재시작 4회 조건으로 다시 돌린 것(확률은 같은 수준, 필터 위반 1건)

- 1~1,253회 실데이터에서 예측 방법 22종(기존 6종 조합, 다출현, 규칙 학습, 유사 구간, 적응형 등)의 "상위 15개 적중 평균"은 모두 무작위 범위(1.94~2.08) 안이었다. **어떤 전략도 게임당 당첨 확률을 올린다는 근거가 없다.** 따라서 새 알고리즘의 합격 기준에 성능 개선을 넣지 않는다.
- 배치 구조는 회차 당첨 확률을 바꾼다. 아래는 무작위 추첨 기준 확률(%)이다. 점수는 무작위로 주었으므로 순수하게 구조의 효과다.

| 고유 게임 수 | 독립 무작위 | 풀 15 | 풀 18 | 풀 24 | 풀 28 | 풀 32 | 풀 36 | 풀 40 | 풀 45 |
|---|---|---|---|---|---|---|---|---|---|
| 5 | 11.4 | 10.6 | 10.9 | 11.2 | 11.5 | 11.8 | 11.9 | 12.0 | 11.7 |
| 10 | 21.4 | 17.1 | 19.3 | 20.3 | 21.7 | 22.6 | 22.7 | 22.9 | 22.7 |
| 15 | 30.4 | 21.9 | 25.5 | 28.0 | 30.6 | 31.8 | 33.0 | 32.8 | 33.2 |
| 20 | 38.3 | 24.9 | 29.2 | 35.3 | 37.6 | 39.6 | 41.1 | 42.7 | 42.6 |
| 30 | 51.5 | 27.6 | 34.8 | 43.5 | 48.4 | 52.0 | 55.1 | 56.7 | 58.7 |
| 50 | 70.1 | 31.0 | 42.1 | 53.8 | 60.9 | 66.3 | 71.6 | 76.0 | 81.0 |
| 100 | 91.0 | 30.8 | 46.1 | 65.9 | 73.8 | 80.3 | 86.3 | 91.8 | 97.7 |

- 현행 집중 배치는 30게임에서 11~14%다(사용 번호가 11~15개뿐).
- 풀 45에서 점수에 비례한 가중치를 주면 30게임 기준 58.7% → 51.8%(약한 가중) → 44.1%(강한 가중)로 떨어진다. 그래서 "예측 반영 강도"는 가중치가 아니라 풀 크기 하나로만 조절한다.
- 분산 배치의 계산 시간은 100게임에 40ms 안팎이다.
- 표의 값은 4회 반복 × 추첨 1만 회 평균이라 ±0.5%p 정도 흔들린다.

---

## 7. Phase 4 — PRO 자동화

### 7.1 최적화기 개편 (두 PRO 기능의 엔진)

대상: `src/analytics/ratioOptimizer.ts`, `src/analytics/strategyOptimizer.ts`, `src/workers/optimizer.worker.ts`.

1. **조합 생성 경로 통일.** 두 최적화기의 빠른 경로가 `findTopCombinationsDeterministic`을 직접 부른다(`ratioOptimizer.ts:473`, `:547`, `strategyOptimizer.ts:516`). Phase 1에서 뽑아낸 "용지의 그룹 수만큼 조합을 고르는 함수"를 부르도록 바꿔, 백테스트와 항상 같은 조합이 나오게 한다. 분산 배치에서는 조합이 풀의 구성에만 좌우되므로 `(회차, 용지 조건, 풀 번호 집합)`을 키로 결과를 기억해 두면 반복 계산이 줄어든다.
2. **비율 탐색이 구매 계획을 따르게 한다.** `LottoRatioOptimizerOptions`(`ratioOptimizer.ts:76`)에 `purchasePlan?: PurchasePlan`을 추가한다. 주어지면 `gamesPerRound` 대신 이 계획의 구조(용지 수, 그룹, 고정수, 제외수, 배치)를 쓰고, **모든 용지가 후보 비율을 쓴다고 가정**한다. 없으면 기존 동작 그대로(p720 호환).
3. **목적 지표 변경.** 후보의 원시 지표에 `hitRounds`를 추가하고, 정렬을 `hitRounds 내림차순 → 기존 순서(Tier → score → …)`로 바꾼다(`rankLottoRatioCandidates :237`, `rankLottoOptimizerCandidates :197`). p720이 이 정렬 함수를 쓰지 않는지 먼저 확인하고, 쓴다면 로또용 함수를 따로 만든다.
4. 기존 시간 가드(`timeout_predicted`)와 중단 처리는 유지한다. 개편 전후로 같은 조건의 탐색 시간을 재서, 3배 넘게 느려지면 멈추고 보고한다.
5. **동치 테스트 확장**(`ratioOptimizer.test.ts`, `strategyOptimizer.test.ts`): 최적화기가 보고한 지표가 같은 설정의 `runWalkForwardBacktest` 결과와 일치하는지를 다음 조건에서 각각 검사한다 — 고정수·제외수가 있는 계획, `allowSameNumbersWithOtherSets`가 켜진 용지와 꺼진 용지가 섞인 계획, 분산 배치, 집중 배치.

### 7.2 자동 전략 찾기 (기존 "AI 최적 비율 찾기")

- 버튼과 모달 제목을 "자동 전략 찾기"로 바꾼다. 모달은 p720과 공유하므로 제목·부제 문구는 `kind === 'lotto'`일 때만 바꾸거나 선택 props(`titleOverride?`, `subtitleOverride?`)로 넘긴다.
- 부제: "과거 구간에서 성적이 가장 좋았던 알고리즘 비율을 찾고, 다른 구간에서 다시 확인합니다. 과거 성적은 다음 추첨 결과와 무관할 수 있습니다."
- `BacktestTab`의 `onRunSearch`(`:1097` 부근)가 `purchasePlan`을 넘긴다.
- 결과 카드에 "당첨 회차 a/R" 표시를 추가한다(`rankSummaryPills`에 항목 추가. 모달 수정 불필요).
- 기본 구간은 "학습 50회 · 검증 30회"로 한다. 검증 구간이 0이면 결과 카드에 "검증 없음: 같은 구간에서 고른 성적입니다"를 표시한다.
- 적용하면 기본 전략의 가중치를 바꾸고, 모든 용지의 전략을 "현재 전략"으로 되돌린다. 되돌린다는 안내를 적용 버튼 근처에 적는다.
- B2 수정(검증 구간 유지)이 여기에도 적용되는지 확인한다.

### 7.3 자동 용지별 배분 (기존 "AI 최적 조합 찾기")

- 이름을 "자동 용지별 배분"으로 바꾼다. 부제는 7.2와 같은 취지로 쓴다.
- 탐색 대상과 흐름은 유지한다. 목적 지표와 조합 생성 경로만 7.1을 따른다.
- 용지가 1장이면 버튼을 비활성으로 두고 "용지가 2장 이상일 때 쓸 수 있습니다"를 보여 준다.

### 7.4 자동 배치 맞춤 (신규, `src/analytics/autoArrangement.ts`)

```ts
export interface AutoArrangementResult {
  poolSize: number;
  table: { poolSize: number; hitProb: number }[];  // 후보별 회차 당첨 확률
  maxHitProb: number;
}
export function findAutoArrangement(input: {
  buildTickets: (arrangement: ArrangementConfig) => number[][];  // 그 배치로 만든 고유 게임들
  retention: number;                                             // 0.85 | 0.90 | 0.95
}): AutoArrangementResult
```

- 후보 풀 크기: 15, 18, 21, 24, 28, 32, 36, 40, 45.
- 후보마다 `buildTickets`로 조합을 만들고 `estimateRoundHitProbability(조합, 20000, 고정 시드)`를 계산한다. 모든 후보에 같은 시드를 쓴다.
- 최대 확률의 `retention`배 이상인 후보 중 가장 작은 풀을 고른다.
- 화면(번호 배치 카드):
  - 버튼 "자동 배치 맞춤". 누르면 계산 후 슬라이더가 그 값으로 움직이고, 후보별 확률 표를 펼쳐 보여 준다.
  - 기준 선택: "전략 중시(85%) / 균형(90%, 기본) / 분산 중시(95%)".
  - 체크박스 "구매 계획이 바뀌면 자동으로 다시 맞춤" — `arrangement.auto`에 저장한다. 켜져 있고 PRO이면, 고유 게임 수·고정수·제외수가 바뀔 때 다시 계산해 `poolSize`를 갱신한다.
- 수동 사용자도 슬라이더를 옮기면 같은 지표를 볼 수 있으므로 같은 값을 직접 찾을 수 있다.
- 테스트: 무작위 점수에서 retention 0.90의 결과가 고유 5게임이면 15~21, 30게임이면 32~40 범위.

### 7.5 원클릭 자동 설정 (신규)

통합 3단계 맨 위의 버튼. 진행 상황을 보여 주는 모달에서 아래를 순서대로 실행한다. 언제든 취소할 수 있고, 취소하면 아무것도 바꾸지 않는다.

1. 자동 배치 맞춤(균형 90%).
2. 전략 후보 비교: 내장 프리셋(`PREDICTOR_PRESETS`, 마킹이 없으면 `isPresetDisabledWithoutPersonal`에 걸리는 것은 제외), 사용자 프리셋, 현재 비율을 후보로 한다. 각 후보를 "학습 구간"(검증 구간 직전 50회)에서 실제 구매 계획으로 백테스트한다. 모든 용지가 그 후보를 쓴다고 가정한다.
3. 학습 구간의 `hitRounds`가 가장 큰 후보를 고른다. 같으면 총 당첨 횟수, 그다음은 후보 목록의 앞 순서.
4. 고른 후보를 "검증 구간"(최근 30회)에서 `computeNullStats: true`로 백테스트한다.
5. 요약을 보여 준다: 고른 풀 크기, 고른 전략, 학습 구간 성적, 검증 구간 성적(당첨 회차 a/30, 무작위 기대 b회, 상위 c%).
6. 버튼: "적용하고 최종 번호 보기"(적용 후 4단계로 이동), "적용만", "취소".

세밀한 5% 단위 탐색은 여기서 하지 않는다(그것은 7.2의 역할). 후보가 20개 안팎이라 수 초 안에 끝나야 한다. 검증은 고른 후보 하나에만 하고, 검증 성적으로 후보를 다시 고르지 않는다.

조율 함수는 화면과 분리해 `src/analytics/autoSetup.ts`에 두고 테스트한다(후보 목록과 회차 데이터를 주면 고른 후보와 두 구간의 결과를 돌려주는 순수 함수).

### 7.6 잠금 표시

2절의 `ProActionButton`으로 5개 버튼을 모두 바꾼다. Phase 5의 두 버튼은 Phase 5에서 붙인다.

### Phase 4 완료 기준

- 7.1의 동치 테스트 통과.
- PRO 계정: 다섯 버튼 중 이 Phase의 네 개가 동작하고, 적용 결과가 수동 컨트롤(슬라이더, 풀 크기, 용지별 드롭다운)에 반영된다. 개발 서버에서 PRO 전환은 `server/authMockService.mjs`의 `admin_set_premium`을 쓴다.
- 비PRO 계정: 버튼이 잠금으로 보이고, 눌러도 설정이 바뀌지 않는다. 같은 설정을 수동으로 만들 수 있다.
- `npm.cmd run build:720pgc` 통과와 함께, p720의 두 최적화 모달이 예전 제목과 동작 그대로인지 화면에서 확인한다.

---

## 8. Phase 5 — 새 알고리즘, 성적표, 자동 적응

새 알고리즘 두 개는 "설정한 기간의 데이터에서 규칙을 찾는 방식"과 "지금과 닮은 과거 구간을 찾아 참고하는 방식"이다. 장기 실험에서 둘 다 무작위와 차이가 없었다(6절). 기본 가중치는 0이고, 사용자가 직접 켜거나 자동 적응이 최근 성적에 따라 켠다.

### 8.1 알고리즘 추가 절차 (두 개 공통)

`doc/ALGORITHM_EXTENSION_GUIDE.md`의 절차에 아래 누락 항목을 더한다.

1. `src/types/lotto.ts:69` `PredictorId`에 id 추가.
2. `src/algorithms/registry.ts` `PREDICTOR_LIST`(`:21`)·`PREDICTOR_MAP`(`:30`)에 등록, 단독 프리셋(`only-<id>`, `category: 'single'`) 추가. 기존 프리셋 11개의 `weights`·`enabled`에 새 키를 0·false로 추가.
3. `src/utils/purchasePlan.ts:123` `PREDICTOR_IDS`에 추가.
4. `src/App.tsx:101`·`:110` 기본 가중치 0, 기본 비활성.
5. `server/lottoService.mjs:556-573`, `php/lotto/api/lib/LottoService.php:609-626` 기본값과 `lotto_normalize_weights`(`:628`)의 허용 키 목록에 추가.
6. `PredictorTab.tsx`, `StrategyEditorModal.tsx`의 라벨·설명.
7. **이전 저장 상태 호환**: 저장된 `weights`·`enabledMap`·사용자 프리셋·용지 커스텀 가중치에 새 키가 없다. 읽는 곳마다 없는 키를 0·false로 처리하는지 확인한다(`applyLoadedUserState`, `computeStrategyRatios`, `evaluateComposite`, 두 최적화기). 테스트로 고정한다.

### 8.2 구간 규칙 학습 (`windowRule`, `src/algorithms/windowRule.ts`)

참조 구현: `scripts/research/lotto_research.ts`의 `featAt`, `makeLogit`, `solve`.

- 표시 이름 "구간 규칙 학습", `periodUsage: { kind: 'window', minRounds: 26 }`. 학습 구간은 최대 300회로 자른다.
- 학습 자료: 학습 구간의 각 회차 s와 각 번호 i에 대해, s 이전 데이터로 만든 특징 12개와 "i가 s회차에 나왔는가".
- 특징: 상수항, 최근 5·10·20·50·100회 출현 수의 표준화 편차 5개, 현재 미출현 회차 수(최대 40)÷10, 직전 회차 출현 여부, 2회 전 출현 여부, 직전 회차에 이웃 번호(±1)가 나온 수, 직전 회차에 끝자리가 같은 번호가 나온 수, 직전 회차에 같은 십의 자리 번호가 나온 수.
- 학습: 릿지 로지스틱 회귀, 뉴턴법 6회. 시작값은 상수항 `ln(p/(1-p))`(p=6/45)이고 나머지는 0. 상수항 외 계수에 λ=50. 한 번에 움직이는 폭은 계수당 ±2로 제한.
- 점수: 다음 회차의 특징에 계수를 곱한 값 → `normalizeScoresTo100`.
- 이유 문구: 기여가 가장 큰 특징을 말로 풀어 쓴다. 예: "이번 구간에서는 최근 20회에 자주 나온 번호가 유리했습니다".
- `includeBonus` 처리는 다른 알고리즘의 관례(`drawContainsNumber`)를 따른다.

### 8.3 유사 구간 탐색 (`analogSegment`, `src/algorithms/analogSegment.ts`)

참조 구현: `analogDirect`, `analogRole`. 단, 아래 두 가지는 참조 구현과 다르게 한다.

- 표시 이름 "유사 구간 탐색", `periodUsage: { kind: 'window', minRounds: 13 }`. 구간 길이 W는 13~52로 자른다.
- **기준 A(번호 구성이 닮은 구간)**: 회차 s의 상태 = s 직전 W회의 번호별 출현 수(평균을 빼고 길이 1로 정규화). 지금 상태와 과거 각 상태의 내적으로 닮은 정도를 잰다. 가장 닮은 25개 회차에 대해, 그 회차에 실제로 나온 번호에 닮은 정도(음수는 0)를 더한다. **지금 구간과 겹치는 최근 W회는 후보에서 뺀다**(참조 구현과 다름. 빼지 않으면 직전 몇 회차만 뽑혀 "최근 다출현"과 같아진다).
- **기준 B(흐름이 닮은 구간)**: 회차 s의 지문 6개 = 직전 두 회차의 중복 번호 수, 직전 회차 번호 합, 직전 회차 홀수 개수, 직전 W회 번호별 출현 수의 표준편차, 15회 이상 안 나온 번호의 수, 직전 회차의 최대−최소. 전체 과거로 표준화한 뒤 유클리드 거리가 가까운 40개 회차를 고른다(참조 구현은 지수 평균 기반이지만 여기서는 직전 W회 출현 수 기반으로 통일).
  - 각 회차에서 번호를 (직전 W회 출현 수 많은 순, 미출현 짧은 순, 번호 작은 순)으로 줄 세워 "순위"를 매긴다.
  - 고른 40개 회차에서 순위별로 실제 당첨된 횟수를 세고, 좌우 3칸 삼각 가중으로 평활한다.
  - 지금 번호의 순위에 해당하는 값을 그 번호의 점수로 한다.
- 최종 점수: 두 기준을 각각 표준화해 더한 값 → `normalizeScoresTo100`.
- 이유 문구 예: "지금과 닮은 과거 구간 25곳(예: 812회 직전) 뒤에 3번 나왔습니다".

### 8.4 두 알고리즘의 테스트

- 점수가 1~45 모두에 대해 5~98 범위로 나온다. 같은 입력이면 같은 결과.
- 이력이 짧을 때(30회 미만) 오류 없이 중립 점수를 낸다.
- 1,253회 데이터에서 `evaluate` 한 번이 50ms 안에 끝난다.
- 기간을 바꾸면 점수가 달라진다.
- 성능 개선은 검사하지 않는다.

### 8.5 알고리즘 성적표 (무료, `src/analytics/algorithmScoreboard.ts`)

```ts
export interface AlgorithmScoreRow {
  id: PredictorId;
  avgTop15Hits: number;   // 최근 R회차, 그 알고리즘 단독 상위 15개에 든 당첨번호 수의 평균
  avgAuc: number;         // 회차별 AUC의 평균. 0.5가 무작위
  band: 'above' | 'within' | 'below';  // 무작위 범위와 비교
}
export function computeAlgorithmScoreboard(opts: {
  allDraws: LottoDraw[]; rounds: number; periodPreset; params; includeBonus;
}): { rows: AlgorithmScoreRow[]; randomBand: [number, number] }
```

- 회차 t의 평가에는 t 이전 데이터만 쓴다. `personalCondenser`는 제외한다.
- AUC: 당첨번호 6개와 나머지 39개의 모든 쌍 중, 당첨번호의 점수가 더 높은 쌍의 비율(동점은 0.5).
- 무작위 범위: `2.00 ± 1.96 × 1.087 / √R` (R=30이면 1.61~2.39).
- 화면: 점수 전략 카드에 접히는 표로 넣는다. 열은 알고리즘, 상위 15개 적중 평균, 무작위 범위 표시. 안내: "최근 R회의 성적입니다. 무작위 범위 안이면 우연과 구별되지 않습니다."
- 회차별 알고리즘 결과는 자동 적응과 함께 쓰므로 `(이력 길이, 기간, 파라미터)`를 키로 기억해 둔다.

### 8.6 자동 적응 (PRO, `src/analytics/adaptiveWeights.ts`)

```ts
export function computeAdaptiveWeights(opts: {
  allDraws: LottoDraw[];      // 대상 회차 이전까지의 이력
  lookback?: number;          // 기본 30
  periodPreset; params; includeBonus;
  fallback: { weights: PredictorWeights; enabled: PredictorEnabledMap };  // 균형 복합
}): { weights: PredictorWeights; enabled: PredictorEnabledMap }
```

- 알고리즘 k마다 `누적_k = Σ_{j=1..30} 0.97^(j-1) × (AUC_{t-j,k} − 0.5) / 0.128`. j=1이 직전 회차다.
- `raw_k = max(0, tanh(0.15 × 누적_k))`. `personalCondenser`는 0.
- 모두 0이면 `fallback`을 돌려준다.
- 아니면 합이 100이 되도록 5 단위로 맞춘다(큰 나머지 순으로 배분). 0보다 크면 활성.
- 최근에 못 맞힌 알고리즘을 "반대로" 쓰는 기능은 넣지 않는다. 슬라이더가 0~100이라 수동으로 같은 설정을 만들 수 없기 때문이다.

화면과 상태:

- **성적표대로 맞추기**(PRO, 한 번 적용): 지금 시점의 `computeAdaptiveWeights` 결과를 슬라이더에 넣는다(`onApplyTunedWeights`).
- **매주 자동 적응**(PRO, 토글): `activePreset`을 `'adaptive'`로 저장한다. 새 컬럼이나 새 최상위 필드는 만들지 않는다.
  - `'adaptive'`는 `PREDICTOR_PRESETS`에 넣지 않는 가상 id다(`'current'`, `'slip-custom'`과 같은 종류).
  - 실제 번호 생성(`App.tsx:633-668`): `activePreset === 'adaptive'`이면 `computeAdaptiveWeights(allDraws)`의 결과로 평가한다.
  - 백테스트(`resolveSlipStrategyForBacktest`, `backtest.ts:175`): 회차마다 그 회차 이전 이력으로 다시 계산한다.
  - 켜져 있는 동안 슬라이더는 읽기 전용으로 현재 계산된 비율을 보여 주고, "자동 적응 중"이라고 표시한다. 끄면 그 비율이 일반 수동 값으로 남는다.
  - 두 최적화기와 원클릭 자동 설정의 후보에는 넣지 않는다. `'adaptive'`가 켜진 상태에서 자동 전략 찾기를 적용하면 자동 적응은 꺼진다.
  - PRO가 아닌 계정에 `'adaptive'`가 저장돼 있어도 엔진은 그대로 동작한다(현행 PRO 판정 수준과 같음).
- 테스트: 특정 알고리즘만 최근 30회 AUC가 높도록 만든 가짜 데이터에서 그 알고리즘의 가중치가 가장 크다. 모두 0.5 이하이면 fallback. 합은 항상 100이고 5의 배수. 백테스트에서 회차 t의 가중치가 t 이후 데이터를 바꿔도 변하지 않는다.

---

## 9. 작업 순서와 세션 운영

| Phase | 내용 | 주요 파일 | 위험도 |
|---|---|---|---|
| 1 | 분산 배치 엔진, 당첨 회차 지표, 서버 필드 보존 | `types/lotto.ts`, `algorithms/spreadArrangement.ts`, `algorithms/ticketGenerator.ts`, `analytics/roundHitProbability.ts`, `analytics/backtest.ts`, `utils/purchasePlan.ts`, `server/lottoService.mjs`, `php/.../LottoService.php` | 중 |
| 2 | 버그 B1·B2·B5·B6·B7 | 알고리즘 파일들, `BacktestTab.tsx`, 두 모달(선택 인자만), `backtest.ts` | 중 |
| 3 | 마법사 통합, 번호 배치 카드, 검증 카드, 비교 목록 | `PredictorTab.tsx`, `BacktestTab.tsx`, `App.tsx`, `MobileStepNavigator.tsx` | 상(화면 변경 폭이 큼) |
| 4 | 최적화기 개편, PRO 자동 기능 4개, 잠금 표시 | 두 최적화기, 워커, `autoArrangement.ts`, `autoSetup.ts`, `ProActionButton.tsx` | 상 |
| 5 | 새 알고리즘 2개, 성적표, 자동 적응 | `windowRule.ts`, `analogSegment.ts`, `algorithmScoreboard.ts`, `adaptiveWeights.ts`, 8.1의 목록 | 중 |
| 6 | 문서 갱신 | `doc/PROJECT_OVERVIEW.md`(현재 코드와 많이 다름), `ALGORITHM_ARCHITECTURE.md`, `ALGORITHM_EXTENSION_GUIDE.md` | 하 |

- 한 세션에 한 Phase만 한다. 시작할 때 필수 4종을 먼저 돌려 출발 상태를 확인하고, 끝날 때 다시 돌린다.
- 각 Phase가 끝나면 바꾼 파일, 추가한 테스트, 필수 4종 결과, 문서와 다르게 구현한 점을 보고한다.
- 문서의 명세가 코드와 맞지 않거나, 완료 기준의 수치를 맞출 수 없으면 임의로 기준을 낮추지 말고 멈추고 보고한다.
- Phase 3과 4는 화면 확인이 필요하다. `npm.cmd run dev`로 띄워 PRO·비PRO 두 계정으로 본다.

### 세션 시작 요청문 (복사해서 사용)

```
c:\dev\toy\lottoPGC\doc\HANDOFF_PRO_AUTOMATION.md 를 처음부터 끝까지 읽고 Phase N만 구현해줘.
- 1절의 규칙을 지키고, 다른 Phase의 작업은 하지 마.
- 시작 전에 필수 4종(npm.cmd test -- --run, npm.cmd run build, npm.cmd run build:720pgc, npm.cmd run verify)을 돌려 현재 상태를 확인하고, 끝난 뒤 다시 돌려 결과를 보여줘.
- 문서 명세가 코드와 안 맞거나 완료 기준을 맞출 수 없으면 기준을 바꾸지 말고 멈추고 알려줘.
- 끝나면 바꾼 파일, 추가한 테스트, 문서와 다르게 구현한 점을 정리해줘. 커밋은 하지 마.
```

---

## 10. 이번 범위에서 하지 않는 것

- 연금복권(`src/p720/`)에 같은 기능 적용.
- PRO 여부의 서버 강제, 결제·가입 흐름.
- DB 스키마 변경.
- 점수에 비례한 번호 가중치 배치, 알고리즘을 "반대로" 적용하는 기능(각각 6절, 8.6의 이유).
- `normalizeScoresTo100`의 5~98 강제 확장 변경. 분산 배치는 점수의 순서만 쓰므로 영향이 없다.
- 저장 번호의 누적 성적 요약. `SavedTab`이 이미 회차별 채점을 하고 있어 뒤로 미룬다.

## 11. 설계자가 정한 값 (바꾸려면 여기만 보면 됨)

| 항목 | 값 | 위치 |
|---|---|---|
| 새 사용자·기존 사용자의 기본 배치 | 분산, 권장 풀 크기 | 3.2 `ensureArrangement` |
| 권장 풀 크기 기준 | 최대 확률의 90% 이상을 유지하는 최소 풀 | 3.2 표, 7.4 |
| 비PRO에게 PRO 버튼 표시하지 않음 | 잠금 상태로 보임 | 2절 |
| 자동 전략 찾기 기본 구간 | 학습 50회 · 검증 30회 | 7.2 |
| 자동 탐색의 목적 지표 | 당첨 회차 수 우선 | 7.1 |
| 원클릭의 전략 후보 | 프리셋과 현재 비율만(세밀 탐색 없음) | 7.5 |
| 자동 적응의 반영 기간 | 최근 30회, 감쇠 0.97 | 8.6 |
| 새 알고리즘 기본 가중치 | 0(꺼짐) | 8.1 |
