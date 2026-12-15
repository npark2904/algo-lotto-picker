# LottoPGC — 프로젝트 개요

> 이 저장소의 목표, 구조, 주요 설계 결정, 실행·검증 방법을 한 번에 파악하기 위한 기준 문서입니다.
> 알고리즘의 원리는 [ALGORITHM_ARCHITECTURE.md](ALGORITHM_ARCHITECTURE.md), 알고리즘을 추가하는 절차는 [ALGORITHM_EXTENSION_GUIDE.md](ALGORITHM_EXTENSION_GUIDE.md)를 봅니다.
> 마지막 갱신: 2026-12-13 (현재 코드 기준. 개발 계획은 [PLAN.md](PLAN.md), 결정·측정 기록은 [WORKLOG.md](WORKLOG.md), 사용자 확인 목록은 [TESTING.md](TESTING.md)).

---

## 1. 무엇을 하는 앱인가

동행복권 로또 6/45 당첨 이력을 분석하고, 사용자가 정한 전략과 구매 계획에 맞춰 번호를 만들어 주는 웹 앱입니다. 같은 저장소에서 연금복권 720+ 앱(`src/p720/`, 빌드 대상 `720pgc`)도 함께 빌드합니다.

- **분석(무료):** 기간별 출현 통계, 평균 수렴 주기(`W*`), 내 직감 적중 통계.
- **번호 만들기(무료):** 4단계 마법사(아래 4.2)에서 전략·구매 계획·번호 배치를 직접 정하고, 같은 설정으로 과거 회차에 돌려 보는 검증(백테스트)을 합니다.
- **결과 확인(무료):** 저장한 번호를 당첨번호와 맞춰 보고, 구매 안 한 게임을 지우고, 번호를 이미지 한 장으로 공유합니다(4.7).
- **PRO 자동 기능:** 무료 사용자가 손으로 할 수 있는 설정을 **자동으로 찾아서 넣어 주는 것**뿐입니다. PRO만 쓰는 엔진이나 알고리즘은 없습니다. 비PRO에게는 버튼이 보이지 않습니다(`ProActionButton`은 PRO일 때만 그립니다. 사용자 결정 2026-12-12).
- **표현 원칙:** 화면 문구에 "정확도 향상", "당첨 보장", "회수율 상승"을 쓰지 않습니다. 자동 기능은 "과거 구간에서 성적이 좋았던 설정을 찾는다"고만 말합니다. 1~1,253회 실험에서 어떤 점수 전략도 무작위와 구별되지 않았습니다(`HANDOFF_PRO_AUTOMATION.md` 6절). 실제로 결과를 바꾸는 것은 **번호 배치 구조**(분산 배치)입니다.

---

## 2. 기술 스택

| 영역 | 사용 기술 |
|---|---|
| 프론트엔드 | React 18, TypeScript(strict), Vite 6, `lucide-react`. 차트는 SVG 직접 구현 |
| 테스트 | Vitest 2 (node 환경, `src/__tests__/*.test.ts`, 컴포넌트 테스트 없음) |
| 무거운 계산 | Web Worker(`src/workers/optimizer.worker.ts`)에서 두 최적화기 실행. 로또 자동 전략 찾기는 Worker 여러 개로 학습 회차를 나눠 계산(`ratioSearch.worker.ts`, `ratioSearchParallel.ts`) |
| 개발용 서버 | Node 22 ESM 미들웨어(`server/*.mjs`, Vite 개발 서버에 연결). 모의 인증 포함 |
| 운영 서버 | PHP 7.0 이상 + SQLite(`php/lotto/api`, `php/720pgc/api`). 닷홈 호스팅에 FTP로 배포 |
| 인증 | 공용 인증 서버 `dothome-auth`와 연동(`src/services/authClient.ts`). PRO 여부는 `authUser.isPremium`으로 화면에서만 판정 |

Windows PowerShell에서는 실행 정책 때문에 `npm` 대신 `npm.cmd`를 씁니다.

---

## 3. 디렉터리 구조 (로또 기준)

```text
lottoPGC/
├── index.html, 720pgc.html          # 두 앱의 진입 HTML
├── vite.config.ts                   # APP_TARGET(lotto | 720pgc)에 따라 base(/lotto/, /720pgc/)와 입력 결정, 개발용 /api 미들웨어 연결
├── data/                            # 개발용 데이터(lotto_draws.json, p720_draws.json, 개발용 사용자 상태)
├── doc/                             # 문서(PLAN, WORKLOG, TESTING, specs/). phase_reports/·HANDOFF는 Phase 1~6 기록
├── .github/workflows/               # 당첨 번호 동기화 수동 실행(workflow_dispatch)만 있음. 예약 실행은 없앰
├── php/lotto/api/                   # 운영 API: index.php(action=draws|sync|entropy|user-state), lib/LottoService.php, schema.sql
├── php/720pgc/api/                  # 연금복권 운영 API
├── public/, public-720pgc/          # 아이콘, manifest, 서비스 워커(PWA)
├── scripts/
│   ├── verify.mjs                   # PHP 7.0 호환·Node 문법·SQLite 스키마·릴리스 빌드 검증
│   ├── build-release.mjs            # release/lotto, release/720pgc 클린 빌드
│   ├── deploy-ftp.mjs               # .env 설정으로 FTP 업로드(요청 시에만 실행)
│   ├── sync-p720-draws.mjs
│   └── research/                    # 연구·측정 스크립트와 보고서(*_report.md). 결정의 근거 수치가 여기 있음
├── server/                          # 개발용 Node 미들웨어: lottoService, p720Service, entropyService, authMockService, devJsonFile(data/*.json 안전한 읽기·쓰기)
└── src/
    ├── App.tsx                      # 상단 메뉴, 사용자 상태(불러오기·저장), 번호 생성 연결
    ├── types/lotto.ts               # 핵심 타입(PredictorId, PurchasePlan, ArrangementConfig, UserState …)
    ├── algorithms/
    │   ├── registry.ts              # PREDICTOR_LIST/MAP, PREDICTOR_PRESETS, evaluateComposite, 저장 상태 보정 함수
    │   ├── meanReversion.ts, gapHazard.ts, emaMomentum.ts, markovSynergy.ts, hurstSpectral.ts
    │   ├── windowRule.ts            # 구간 규칙 학습(기본 꺼짐)
    │   ├── analogSegment.ts         # 유사 구간 탐색(기본 꺼짐)
    │   ├── personalCondenser.ts     # 불운 역전(1단계 마킹 필요)
    │   ├── historyTables.ts, learningWindow.ts, normalize.ts
    │   ├── spreadArrangement.ts     # 분산 배치(커버리지 탐색)
    │   └── ticketGenerator.ts       # 용지·그룹별 조합 생성, PlanArranger(용지 순서대로 배치)
    ├── analytics/
    │   ├── backtest.ts              # 인과적 워크포워드 백테스트(회차 t는 t-1까지만 사용)
    │   ├── roundHitProbability.ts   # 무작위 추첨 기준 "회차 당첨 확률"(몬테카를로)
    │   ├── planRoundEvaluator.ts    # 최적화기용 회차 평가(분산 배치 접두 재사용)
    │   ├── ratioOptimizer.ts        # 자동 전략 찾기의 엔진(p720과 공유)
    │   ├── autoArrangement.ts       # 후보 번호 개수 규칙(최댓값 − 0.5%p)을 측정·검증하는 함수
    │   ├── autoSetup.ts             # 원클릭 자동 설정
    │   ├── crowdScore.ts            # 고배당 옵션의 군중도 모델(상수)
    │   └── convergence.ts, frequency.ts, personalLuck.ts
    ├── hooks/                       # useArrangementMetric, useAutoDrawSync(접속 시 최신 회차 자동 갱신)
    ├── components/                  # 화면. 3단계 카드는 StrategyScoreCard, ArrangementCard, BacktestTab. 결과 확인은 SavedTab, 공유 창은 ShareImageModal
    ├── workers/                     # optimizer.worker.ts, optimizerWorkerClient.ts, ratioSearch.worker.ts·ratioSearchParallel.ts(로또 병렬 탐색), p720RatioSearch*.ts(연금복권 병렬 탐색)
    ├── utils/                       # purchasePlan(계획 정규화), combinatorics(필터·채점), secureRng, strategyRatio, userStateMigration, drawFreshness, savedTicketEdit, shareCanvas·shareLotto …
    └── p720/                        # 연금복권 720+ 앱(같은 구조. utils/shareP720, utils/savedTickets, analytics 별도)
```

---

## 4. 주요 설계

### 4.1 데이터와 저장
- 당첨 이력은 운영에서는 PHP API가 동행복권에서 받아 SQLite에 쌓고, 개발에서는 `data/lotto_draws.json`을 씁니다.
- 사용자 상태(가중치, 켜기/끄기, 프리셋, 구매 계획, 저장 번호 등)는 로그인한 사용자별로 서버에 저장합니다.
- **새 필드는 모두 선택 필드이고 기본값이 있습니다.** 예전 상태를 읽을 때:
  - `ensureArrangement`가 배치 설정을 채웁니다.
  - `completePredictorWeights` / `completeEnabledMap`이 새 알고리즘 키를 0·꺼짐으로 채웁니다.
  - `migrateLoadedUserState`(`utils/userStateMigration.ts`)가 제거된 기능의 값을 정리합니다. 'adaptive' 프리셋은 'custom'으로 바꾸고, 용지별 전략 필드는 지워서 모든 용지가 점수 전략을 따르게 합니다. 고정수·제외수·줄 그룹·배치는 그대로 둡니다.
  - 서버 쪽 정규화도 같은 기본값을 씁니다(`server/lottoService.mjs`, `LottoService.php`).

### 4.2 번호 뽑기 마법사 (4단계)
1. **불운 역전 마킹(선택):** 7×7 용지 화면에서 1차·2차 직감 번호와 제외수를 고릅니다.
2. **구매 계획:** 용지(5줄) 수, 줄별 그룹, 용지별 고정수·제외수, "다른 용지와 같은 번호 허용" 여부를 정합니다. 모두 용지 카드 안에 있습니다.
3. **전략 · 검증:** 위에서 아래로 다음 카드가 있습니다.

   | 카드 | 내용 | PRO 버튼 |
   |---|---|---|
   | 자동 설정 | 원클릭 자동 설정 | 원클릭 자동 설정 |
   | 점수 전략 | 참고 기간, 프리셋, 알고리즘 슬라이더, 고급 설정 | 자동 전략 찾기 |
   | 번호 배치 | 분산/집중, 후보 번호 개수(게임 수에 맞춰 자동), 회차 당첨 확률 | — |
   | 검증 | 백테스트 실행, 결과 요약, 비교 목록, 상세 | — |

4. **최종 추천 번호:** 용지 단위로 출력하고, 다시 섞기와 저장을 합니다.

상단 메뉴는 `정보 확인`(확률·수렴 주기 / 당첨 번호 이력 / 내 직감 적중 통계), `번호 뽑기`, `결과 확인`(저장된 번호와 채점) 세 가지입니다.

### 4.3 번호 배치
- **분산 배치(기본):** 점수 상위 N개(후보 번호)를 두고, 여러 게임이 서로 다른 3개 조합을 최대한 덮도록 고릅니다(`spreadArrangeGames`). 시드가 같으면 결과도 같습니다.
- **후보 번호 개수:** 게임 수로 정해집니다(`recommendedPoolSize`, 모든 사용자 공통, 수동 선택 없음). 무작위 추첨에서 회차 당첨 확률이 최댓값에서 0.5%p 안인 개수 중 가장 작은 것입니다. 15게임 이상이면 45개(전체)입니다. App이 저장할 때마다 `withAutoPoolSize`로 맞춥니다.
- **점수 동점 처리:** 커버 정도가 같은 후보 사이에서는 점수 상위 9개 번호를 먼저 고릅니다(`numberBonus`). 회차 당첨 확률은 바뀌지 않고, 점수 전략이 어떤 번호끼리 묶일지를 정합니다.
- **집중 배치:** 점수 순서대로 조합을 고르는 예전 방식입니다.
- 점수 전략은 "어떤 번호가 후보에 드는가"(후보가 45개 미만일 때)와 "어떤 번호끼리 묶이는가"를 정합니다.
- **선택 기능(둘 다 기본 끔):** 고급 설정의 "최근 가중 반감기"(시간 감쇠, 26·52·104·208회)와 번호 배치 카드의 "다른 사람과 덜 겹치는 번호 고르기"(고배당, 보통·강하게)입니다. 당첨 확률은 바꾸지 않습니다. 고배당을 켜면 번호 계산이 약 2.5~3.7배 느립니다.
- 화면의 "회차 당첨 확률"은 무작위 추첨 기준의 구조적 확률입니다(`estimateRoundHitProbability`).

### 4.4 검증(백테스트)과 자동 탐색의 공통 규칙
- **인과성:** 회차 t의 점수와 조합은 t-1회까지의 데이터로만 만듭니다.
- **같은 코드 경로:** 백테스트, 실제 번호 생성, 두 최적화기가 모두 `PlanArranger`로 조합을 만듭니다. 그래서 최적화기가 보고한 지표가 같은 설정의 백테스트와 같습니다(`optimizerPlanEquivalence.test.ts`).
- **목적 지표:** 자동 탐색은 "당첨 회차 수(5등 이상이 하나라도 나온 회차)"를 먼저 보고, 그다음 기존 등수·점수 순서를 봅니다.
- **구간 분리:** 자동 전략 찾기와 원클릭 설정은 학습 구간(기본 50회)에서 고르고, 그 뒤 검증 구간(기본 30회)에서 다시 확인합니다. 검증 성적으로 후보를 다시 고르지 않습니다.

### 4.5 PRO 자동 기능
| 기능 | 하는 일 | 수동으로 같은 설정을 만드는 곳 |
|---|---|---|
| 원클릭 자동 설정 | 후보 번호 개수(표) → 프리셋·현재 비율 비교(학습 50회) → 검증(30회) → 적용 | 3단계 각 카드 |
| 자동 전략 찾기 | 알고리즘 비율을 5% 단위로 탐색하고 검증. 당첨 회차 차이가 작으면(학습 회차 기준 표준편차의 절반 이내) 쓰는 알고리즘이 적은 비율을 앞에 둠. 알고리즘 하나만 쓴 기준선을 함께 보여 줌. 적용하면 점수 전략의 비율이 바뀜 | 점수 전략 카드 슬라이더, 검증 카드 비교 목록 |

### 4.6 난수
- 실제 번호 생성은 OS 하드웨어 난수(`crypto.getRandomValues`)와 NIST Randomness Beacon 펄스를 XOR로 결합합니다(`secureRng.ts`, 엔트로피 API).
- 테스트와 백테스트, 분산 배치 탐색은 시드를 고정해 결과를 재현할 수 있게 합니다.

### 4.7 결과 확인: 삭제 모드와 이미지 공유 (로또·연금복권 공통 구조)
- **채점:** 저장 세트(`SavedTicketSet`, 연금복권 `SavedPensionTicketSet`)를 당첨번호와 맞춥니다. 로또는 `evaluateMatchRank`, 연금복권은 `evaluateGeneratedTicket`입니다. 저장은 사용자 상태에 들어가며 새 필드는 선택 필드입니다.
- **삭제 모드("구매 안한 게임 삭제하기"):** 용지(연금복권은 항목) 전체나 게임 단위로 지웁니다. 당첨된 게임은 잠기고(로또 등수 > 0, 연금복권 당첨금 > 0) 지울 수 없습니다. 규칙은 순수 함수 `removeTicketsFromSets`(`utils/savedTicketEdit.ts`, `p720/utils/savedTickets.ts`)에 있습니다. 남은 게임의 번호(`index`·`slipIndex`)는 다시 매기지 않고, 게임이 모두 지워진 세트는 함께 지웁니다. 한 회차씩 삭제하던 기존 버튼과 "모두 펼치기"는 그대로입니다.
- **이미지 공유:** 세트 머리글의 "공유" 버튼이 `ShareImageModal`을 엽니다. 라이브러리 없이 canvas로 폭 1080px 이미지 한 장을 그립니다(`utils/shareCanvas.ts` 공용, `shareLotto.ts`·`p720/utils/shareP720.ts`가 세트를 그림 구조로 바꿈). 용지·항목을 2열로 놓고 게임(줄)마다 색(하늘색·연녹색·흰색·검정·노랑)과 글자 막대를 붙여 매장에서 보고 그대로 구매하기 쉽게 합니다. 추첨된 회차는 당첨번호와 일치 표시를 기본으로 넣고 끌 수 있습니다. 공유(Web Share API, 파일 지원 시), 저장, 복사, 텍스트 복사를 제공하고 이미지에 계정 정보는 없습니다.

- **매진 번호 교체(연금복권):** 구매하려던 번호가 매진이면 4단계 번호 카드와 저장함 번호 카드의 "매진 교체"로 그 번호만 통째로 새 번호로 바꿉니다(`utils/soldOutReplace.ts`, 공통 패널 `SoldOutReplacePanel`). 후보는 같은 구매·같은 회차 다른 세트·매진 기록과 겹치지 않고 끝자리 덮기를 되살립니다. 후보도 매진이면 그 후보만 새로 채웁니다. 실구매 체크한 번호도 교체되며 표시는 해제됩니다. 이력은 번호의 `soldOutKeys`·`replacedFrom` 선택 필드에 남습니다.
- **AI 비서 요청(로또):** 저장함의 추첨 전 회차 용지마다 "AI비서(피클/뮤즈)에게 요청하기" 드롭다운(항목 "구매 요청")이 있고, 동행복권 구매한도 5,000원에 맞춰 용지 1장(최대 5게임)만 구매 요청 문구를 이미지로 그려 공유 창(없으면 이미지 복사·저장)으로 보냅니다(`utils/assistantRequest.ts`, 이미지 `utils/requestImage.ts`, 공용 드롭다운 `components/AssistantRequestMenu.tsx`).
- **AI 비서 요청(연금복권):** 저장함 세트와 4단계의 "AI비서(피클/뮤즈)에게 요청하기" 드롭다운이 매진 확인(저장한 번호와 대안 번호 전체) 또는 구매 요청(실구매 체크한 번호만, 없으면 안내 팝업) 문구를 이미지 한 장으로 그려 기기 공유 창(없으면 이미지 복사·저장)으로 보냅니다(`utils/assistantRequest.ts`, `utils/requestImage.ts`). 피클이 공유로 글자를 받지 않아 글자로는 보내지 않습니다. PC에서는 AI 비서 요청을 누르면 요청 내용을 글자로 보여 주는 팝업(긴 내용은 내부 스크롤, 아래에 카카오톡·메일·텍스트 복사·OS 공유)이 열리고, 번호 이미지 공유 창은 카카오톡·메일·이미지 복사·OS 공유를 제공합니다(`utils/desktopShare.ts`). 구매는 사용자의 AI 비서 앱에서만 일어나고 앱은 결제하지 않으며, 문구는 결제 전 확인을 요청합니다.

### 4.8 당첨 번호 갱신
- 당첨 이력은 서버 `draws`로 읽고, 서버가 동행복권에서 받아 오는 `sync`는 30초 쿨다운이 있습니다.
- 앱은 접속할 때와 화면에 다시 보일 때(1분에 한 번 이하) `useAutoDrawSync`로 확인합니다. 기대 회차는 첫 회차 반영 시각에서 7일씩 더해 계산합니다(`drawFreshness.ts`: 로또 1회 2002-12-07 21:00 KST, 연금복권 1회 2020-05-07 19:20 KST). 반영 시각이 지났는데 최신 회차가 그보다 낮고 72시간이 지나지 않았으면 `sync`를 한 번 부르고, 실패하면 `draws`를 다시 읽어 다른 접속자가 반영한 이력을 받습니다. 그래도 못 받으면 "최신 회차 업데이트에 실패했습니다. 잠시 후 다시 시도해 주세요."를 보입니다. 성공하면 "최신 N회차까지 자동으로 반영되었습니다."를 보입니다.
- GitHub Actions는 예약 실행이 없고 수동 실행만 있습니다.

---

## 5. 명령어

| 명령 | 설명 |
|---|---|
| `npm.cmd run dev` | 개발 서버(`http://127.0.0.1:5173/lotto/`, 모의 인증·API 포함). PRO 전환은 `server/authMockService.mjs`의 `admin_set_premium` |
| `npm.cmd test -- --run` | 단위 테스트 |
| `npm.cmd run build` | 타입 검사 + 로또 빌드(`dist/`) |
| `npm.cmd run build:720pgc` | 타입 검사 + 연금복권 빌드 |
| `npm.cmd run verify` | PHP 7.0 호환, Node 문법, SQLite 스키마, 릴리스 빌드 검증 |
| `npm.cmd run build:release` | 배포용 `release/` 클린 빌드 |
| `npm.cmd run deploy:ftp` | FTP 업로드(`.env` 필요). 사용자가 요청할 때만 실행 |

변경을 마치면 `test`, `build`, `build:720pgc`, `verify` 네 가지를 모두 통과시킵니다. PHP 코드는 7.0 문법만 씁니다(`fn()`, `str_contains`, `??=` 금지).

---

## 6. 작업할 때 지킬 것

- 로또와 연금복권이 같이 쓰는 파일은 `RatioOptimizerModal`, `OptimizerScopeFields`, `NumericInput`, `ShareImageModal`, `shareCanvas`, `backNavigation`, `secureRng`, `optimizerTiming`, `optimizerWorkerClient`, `analytics/ratioOptimizer`, `authClient`, `MobileStepNavigator`, `StepSwipeArea`, `WizardFooter`, `useAutoDrawSync`, `drawFreshness`입니다. 고칠 때는 선택 인자나 새 export로 추가하고, 다른 앱의 기본 문구·동작을 바꾸지 않습니다.
- 백테스트의 인과성(회차 t는 t-1까지만)을 지킵니다.
- 저장 상태에 새 필드를 넣을 때는 선택 필드로 두고 기본값을 줍니다.
- `.env`는 열지 않습니다. 커밋·푸시·배포는 요청이 있을 때만 합니다.
