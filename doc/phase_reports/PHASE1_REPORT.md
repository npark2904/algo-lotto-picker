# Phase 1 완료 보고 — 분산 배치 엔진 · 당첨 회차 지표 · 서버 필드 보존

작성일 2026-12-11. 기준 문서: `doc/HANDOFF_PRO_AUTOMATION.md` 3절.

## 1. 필수 4종 결과

| 명령 | 시작 전 | 완료 후 |
|---|---|---|
| `npm.cmd test -- --run` | 통과 (9개 파일, 65개) | 통과 (10개 파일, 85개) |
| `npm.cmd run build` | 통과 | 통과, 경고 없음 |
| `npm.cmd run build:720pgc` | 통과 | 통과, 경고 없음 |
| `npm.cmd run verify` | 통과 | 통과 |

## 2. 바꾼 파일

| 파일 | 내용 |
|---|---|
| `src/algorithms/spreadArrangement.ts` (신규) | 분산 배치 엔진 `spreadArrangeGames`, 상태 `createSpreadState`, 시드 생성기 `createSeededRng`·`mixSeed`, 필터 위반 수 `countFilterViolations`. 참조 구현(`spreadTickets`·`violCount`)의 목적 함수와 상수를 그대로 옮기고 가중치는 모두 1, 추가 재시작 4회 |
| `src/analytics/roundHitProbability.ts` (신규) | `estimateRoundHitProbability`, `poissonBinomialPercentile`, `SINGLE_GAME_WIN_PROB` |
| `src/types/lotto.ts` | `ArrangementMode`, `ArrangementConfig`, `PurchasePlan.arrangement?`, `BacktestRoundDetail.winCount`·`nullHitProb?`, `BacktestResult.hitRounds`·`expectedWinsRandom`·`nullStats?` |
| `src/utils/purchasePlan.ts` | `normalizePurchasePlan`이 `arrangement`를 보존·클램프(없으면 추가하지 않음). `ensureArrangement`, `countDistinctGames`, `recommendedPoolSize` 추가 |
| `src/algorithms/ticketGenerator.ts` | 용지별 조합 선택을 `selectSlipCombinations`로 뽑아 export. `arrangementSeed` 옵션, 분산 상태의 용지 간 공유(같은 번호 허용 용지는 별도), 요약 문구 `분산 배치 · 상위 V개` |
| `src/analytics/backtest.ts` | `arrangementSeed: target.round`, `winCount`, `hitRounds`, `expectedWinsRandom`, `computeNullStats` 옵션 |
| `src/App.tsx` | 기본 상태와 불러온 상태에 `ensureArrangement` 적용. `handleDeleteCustomPreset`이 `arrangement`를 보존 |
| `src/components/PredictorTab.tsx` | `commitSlips`가 `arrangement`를 보존(화면 변화 없음) |
| `server/lottoService.mjs`, `php/lotto/api/lib/LottoService.php` | 용지의 `fixedNumbers`·`excludedNumbers`·`allowSameNumbersWithOtherSets`와 계획의 `arrangement` 보존. 검증 규칙은 클라이언트와 같음 |

## 3. 추가한 테스트

`src/__tests__/spreadArrangement.test.ts` 20개: 3.8절 완료 기준 1~11 전부, 단일 게임 확률·포아송 이항 분포 검증, Node 서버 정규화와 클라이언트 정규화의 일치.

## 4. 실측값 (6절 실험값과 비교)

| 조건 | 실측 | 실험 |
|---|---|---|
| 30게임, 풀 45 | 58.5% | 58.7% |
| 50게임, 풀 45 | 81.1% | 81.0% |
| 30게임, 풀 28 | 48.1% | 48.4% |
| 30게임, 집중 배치 | 11.4% | 11~14% |
| 실데이터 최근 200회, 분산 45 | 110회 (55%) | 56% |
| 실데이터 최근 200회, 집중 | 28회 (14%) | 14% |

- 기본 필터에서 풀 15~45, 5~50게임 전 조건 필터 위반 0건.
- 100회차 × 30게임 분산 백테스트 약 0.9초.

## 5. 문서와 다르거나 문서에 없던 판단

1. 불운 역전 쿼터 위반은 부족·초과한 개수만큼 센다(여부만 세면 개선 방향을 잃는다).
2. 고정수가 많아 풀 안에서 새 조합을 만들 수 없으면, 그 게임만 제외수를 뺀 전체 번호로 넓혀 다시 만든다(중복 조합 방지).
3. 저장된 풀 크기가 숫자가 아니면 권장 풀 크기로 채운다. `auto`는 불리언일 때만 보존한다. 클라이언트·서버 동일.
4. 실데이터 테스트(완료 기준 9)는 불운 역전을 끄고 돌렸다. 마킹이 없는 상태이고, 참조 실험도 이 알고리즘을 뺐으며, Phase 2 B6 규칙과 같다.
5. 목록 밖 파일 2곳(`PredictorTab.tsx` `commitSlips`, `App.tsx` `handleDeleteCustomPreset`)을 고쳐 계획을 다시 만들 때 `arrangement`가 사라지지 않게 했다.
6. PHP 실행 파일이 이 환경에 없어 PHP 정규화는 `verify`의 정적 검사만 거쳤다.

## 6. 다음 Phase로 넘긴 것

- `ensureArrangement`로 모든 사용자의 실제 번호가 분산 배치로 바뀌었다(11절 기본값).
- `BacktestTab.tsx:260`은 `{ slips: effectiveSlips }`만 넘겨 4단계 백테스트가 집중 배치로 돈다. Phase 3에서 `arrangement`를 함께 넘긴다.
- `strategyOptimizer.ts:1093`의 후보 계획도 `arrangement`를 버린다. Phase 4(7.1)에서 처리한다.
