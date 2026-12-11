# 알고리즘 추가 및 확장 가이드 (LottoPGC & 720PGC)

> 추후 로또(`src/`) 또는 연금복권(`src/p720/`)에 새로운 예측 알고리즘을 추가할 때, 누락 없이 동작하도록 반드시 확인·수정해야 하는 파일 목록과 이유를 정리한 문서입니다.

---

## 1. 핵심 주의사항: 왜 레지스트리 외의 배열에도 등록해야 하는가?

1. **로또 `PREDICTOR_IDS` ([src/utils/purchasePlan.ts](../src/utils/purchasePlan.ts))**
   - **역할**: 용지별 커스텀 전략(`customWeights`, `customEnabled`)을 저장하거나 불러올 때 유효성 검증(`sanitizeWeights`, `sanitizeEnabled`)을 수행하는 기준 목록입니다.
   - **누락 시 문제**: `sanitizeWeights`와 `sanitizeEnabled`가 `PREDICTOR_IDS` 배열을 순회하며 값을 복사하기 때문에, 새 알고리즘 ID가 이 배열에 없으면 **용지별 커스텀 설정에 새 알고리즘 비율이 저장되지 않고 0으로 버려집니다.**

2. **연금복권 `STAT_PREDICTOR_IDS` ([src/p720/algorithms/ticketGenerator.ts](../src/p720/algorithms/ticketGenerator.ts))**
   - **역할**: `getPureStatSlotScores()`에서 **불운 역전(`personalCondenser`)을 제외한 순수 통계 알고리즘들만의 가중 평균 점수**를 재계산할 때 사용하는 목록입니다. (1단계 직감 마킹이 꺼진 자리(Mask-OFF)에는 개인 직감 점수를 빼고 순수 통계 점수만 적용하기 위함)
   - **누락 시 문제**: 새 통계 알고리즘이 추가되었는데 `STAT_PREDICTOR_IDS`에 없으면, 불운 역전이 켜진 상태에서 **Mask-OFF 자리에 새 알고리즘의 점수가 전혀 반영되지 않습니다.**

---

## 2. 새 알고리즘 추가 체크리스트 (로또 `src/`)

> 2026-12 `windowRule`, `analogSegment`를 추가하며 실제로 거친 절차입니다. 현재 등록된 알고리즘은 8개입니다: `meanReversion`, `gapHazard`, `emaMomentum`, `markovSynergy`, `hurstSpectral`, `windowRule`, `analogSegment`, `personalCondenser`.

1. **타입 정의 ([src/types/lotto.ts](../src/types/lotto.ts))**
   - `PredictorId` 유니온에 새 ID를 추가합니다.
   - `PredictorWeights`·`PredictorEnabledMap`은 `Record<PredictorId, …>`입니다. 그래서 키를 빠뜨린 객체 리터럴(프리셋, 기본값, 테스트 픽스처)은 타입 검사에서 걸립니다. 이 오류 목록이 곧 수정할 곳 목록입니다.
2. **알고리즘 구현 ([src/algorithms/](../src/algorithms/))**
   - `LottoPredictor` 인터페이스를 구현하고, `normalizeScoresTo100`으로 5~98 점수를 반환합니다.
   - 참고 기간을 쓰면 `periodUsage: { kind: 'window', minRounds }`와 `resolveLearningDraws`를 씁니다.
   - 보너스는 `drawContainsNumber` 관례를 따릅니다.
   - 이력이 짧을 때(예: 30회 미만) 오류 없이 중립 점수(50)를 줍니다.
   - **한 번 평가가 50ms를 넘지 않게 합니다.** 성적표와 자동 적응이 회차마다 모든 알고리즘을 다시 돌리기 때문입니다.
3. **레지스트리 ([src/algorithms/registry.ts](../src/algorithms/registry.ts))**
   - `PREDICTOR_LIST`, `PREDICTOR_MAP`에 등록합니다. 목록 순서가 화면 순서입니다.
   - 단독 프리셋 `only-<id>`(`category: 'single'`)를 추가합니다.
   - **기존 프리셋 전부**의 `weights`·`enabled`에 새 키를 0·false로 추가합니다.
4. **구매 계획 정규화 ([src/utils/purchasePlan.ts](../src/utils/purchasePlan.ts))**
   - `PREDICTOR_IDS`에 추가합니다(필수, 1절 참고).
5. **기본값**
   - `src/App.tsx`의 `DEFAULT_WEIGHTS`·`DEFAULT_ENABLED`에 추가합니다.
   - 용지 커스텀 전략 이름에 쓰는 약칭 목록(`activeParts`)에도 추가합니다.
   - `server/lottoService.mjs`의 `getDefaultUserState().weights`에 추가합니다.
   - `php/lotto/api/lib/LottoService.php`의 `lotto_default_user_state()['weights']`에 추가합니다. `lotto_normalize_weights`는 이 기본값의 키를 허용 목록으로 쓰므로, 여기에 없으면 서버가 저장된 값을 버립니다.
6. **이전 저장 상태 호환**
   - 예전에 저장된 `weights`, `enabledMap`, 사용자 프리셋, 용지 커스텀 가중치에는 새 키가 없습니다.
   - `App.applyLoadedUserState`가 `completePredictorWeights` / `completeEnabledMap`으로 없는 키를 0·false로 채웁니다. 새 경로에서 저장 상태를 읽는다면 같은 함수를 씁니다.
   - 엔진 쪽(`evaluateComposite`, `computeStrategyRatios`, 두 최적화기)은 `weights[id] ?? 0`, `enabled[id]`로 읽으므로 없는 키를 0·꺼짐으로 처리합니다.
7. **화면 라벨**
   - `PredictorTab`, `StrategyScoreCard`, `StrategyEditorModal`, 성적표는 알고리즘 객체의 `name`·`shortName`·`description`을 그대로 씁니다. 별도 라벨 맵은 없습니다.
8. **자동 탐색과 성적표에 미치는 영향**
   - `ratioOptimizer.ts`는 모달에서 고른 알고리즘만 탐색합니다. 알고리즘이 6개 이상이면 5% 완전 탐색 대신 2단 격자 줌인(10% → 5%)으로 바뀝니다.
   - 로또의 "자동 전략 찾기"는 기본 선택 목록(`BacktestTab.tsx`의 `RATIO_SEARCH_DEFAULT_IDS`)을 따로 둡니다. 기본 꺼짐 알고리즘을 추가하면 여기서 빼 둘지 정합니다.
   - `strategyOptimizer.ts`와 원클릭 자동 설정은 `PREDICTOR_PRESETS` 전체를 후보로 씁니다. 단독 프리셋 하나가 늘면 탐색 조합도 늘어납니다(용지 3장 집중 배치 기준 P³).
   - 성적표와 자동 적응(`SCOREBOARD_PREDICTOR_IDS`)은 `personalCondenser`를 뺀 `PREDICTOR_LIST` 전체를 자동으로 포함합니다.
9. **테스트**
   - 점수 범위(5~98), 결정성, 짧은 이력, 성능, 기간 변경 반응을 검사합니다(예: `phase5Adaptive.test.ts`).
   - 알고리즘 목록을 고정해 둔 테스트(`phase2Bugfixes.test.ts`의 기간 배지 목록)를 함께 고칩니다.

## 3. 새 알고리즘 추가 체크리스트 (연금복권 `src/p720/`)

1. **타입 정의 ([src/p720/types/p720.ts](../src/p720/types/p720.ts))**
   - `PredictorId` 유니온 타입에 새 ID 추가
2. **알고리즘 구현 및 레지스트리 등록 ([src/p720/algorithms/registry.ts](../src/p720/algorithms/registry.ts))**
   - `PensionPredictor` 인터페이스 구현 및 `PREDICTOR_LIST`, `PREDICTOR_MAP`, `PREDICTOR_PRESETS` 등록
3. **순수 통계 점수 목록 등록 ([src/p720/algorithms/ticketGenerator.ts](../src/p720/algorithms/ticketGenerator.ts))**
   - 새 알고리즘이 개인 직감(`personalCondenser`) 계열이 아닌 통계 알고리즘이면 `STAT_PREDICTOR_IDS`에 반드시 추가 (필수)
4. **기본 가중치·상태 초기화**
   - `src/p720/App.tsx`, `server/p720Service.mjs`, `php/720pgc/api/lib/P720Service.php`의 기본 가중치·활성화 맵 반영
5. **최적화 엔진 자동 반영 확인**
   - `src/p720/analytics/ratioOptimizer.ts` 및 `src/p720/analytics/strategyOptimizer.ts`는 `PREDICTOR_LIST`를 동적으로 참조합니다.

---

## 4. 검증 명령어

수정 후 반드시 아래 4가지를 모두 실행해 통과를 확인합니다:

```powershell
npm.cmd test -- --run
npm.cmd run build
npm.cmd run build:720pgc
npm.cmd run verify
```
