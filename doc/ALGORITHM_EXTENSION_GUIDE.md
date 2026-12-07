# 알고리즘 추가 및 확장 가이드 (LottoPGC & 720PGC)

> 추후 로또(`src/`) 또는 연금복권(`src/p720/`)에 새로운 예측 알고리즘을 추가할 때, 누락 없이 동작하도록 반드시 확인·수정해야 하는 파일 목록과 이유를 정리한 문서입니다.

---

## 1. 핵심 주의사항: 왜 레지스트리 외의 배열에도 등록해야 하는가?

1. **로또 `PREDICTOR_IDS` ([src/utils/purchasePlan.ts](file:///c:/dev/toy/lottoPGC/src/utils/purchasePlan.ts))**
   - **역할**: 용지별 커스텀 전략(`customWeights`, `customEnabled`)을 저장하거나 불러올 때 유효성 검증(`sanitizeWeights`, `sanitizeEnabled`)을 수행하는 기준 목록입니다.
   - **누락 시 문제**: `sanitizeWeights`와 `sanitizeEnabled`가 `PREDICTOR_IDS` 배열을 순회하며 값을 복사하기 때문에, 새 알고리즘 ID가 이 배열에 없으면 **용지별 커스텀 설정에 새 알고리즘 비율이 저장되지 않고 0으로 버려집니다.**

2. **연금복권 `STAT_PREDICTOR_IDS` ([src/p720/algorithms/ticketGenerator.ts](file:///c:/dev/toy/lottoPGC/src/p720/algorithms/ticketGenerator.ts))**
   - **역할**: `getPureStatSlotScores()`에서 **불운 역전(`personalCondenser`)을 제외한 순수 통계 알고리즘들만의 가중 평균 점수**를 재계산할 때 사용하는 목록입니다. (1단계 직감 마킹이 꺼진 자리(Mask-OFF)에는 개인 직감 점수를 빼고 순수 통계 점수만 적용하기 위함)
   - **누락 시 문제**: 새 통계 알고리즘이 추가되었는데 `STAT_PREDICTOR_IDS`에 없으면, 불운 역전이 켜진 상태에서 **Mask-OFF 자리에 새 알고리즘의 점수가 전혀 반영되지 않습니다.**

---

## 2. 새 알고리즘 추가 체크리스트 (로또 `src/`)

1. **타입 정의 ([src/types/lotto.ts](file:///c:/dev/toy/lottoPGC/src/types/lotto.ts))**
   - `PredictorId` 유니온 타입에 새 ID 추가
2. **알고리즘 구현 및 레지스트리 등록 ([src/algorithms/](file:///c:/dev/toy/lottoPGC/src/algorithms/registry.ts))**
   - `LottoPredictor` 인터페이스를 구현한 파일 작성 (0~100 정규화 점수 반환; 현재 `meanReversion`, `gapHazard`, `emaMomentum`, `markovSynergy`, `hurstSpectral`, `personalCondenser` 6종 등록)
   - `src/algorithms/registry.ts`의 `PREDICTOR_LIST`, `PREDICTOR_MAP` 및 기본 프리셋(`PREDICTOR_PRESETS`) 등록
3. **구매 계획 커스텀 정규화 ([src/utils/purchasePlan.ts](file:///c:/dev/toy/lottoPGC/src/utils/purchasePlan.ts))**
   - `PREDICTOR_IDS` 배열에 새 ID 추가 (필수)
4. **기본 가중치·상태 초기화**
   - `src/App.tsx`의 기본 `weights` / `enabledMap` 및 `server/lottoService.mjs`, `php/lotto/api/lib/LottoService.php`의 기본 가중치 맵에 기본값(`0` / `false` 또는 기본 비율) 반영
5. **UI 라벨/설명 확인**
   - `src/components/PredictorTab.tsx`, `src/components/StrategyEditorModal.tsx`의 요약 라벨 맵(있을 경우)에 짧은 이름 추가
6. **최적화 엔진 자동 반영 확인**
   - `src/analytics/ratioOptimizer.ts` 및 `src/analytics/strategyOptimizer.ts`는 `PREDICTOR_LIST`를 동적으로 참조하며, `K >= 6`일 때 자동으로 **2단 격자 줌인 탐색(10% → 5%)**으로 전환됩니다.

---

## 3. 새 알고리즘 추가 체크리스트 (연금복권 `src/p720/`)

1. **타입 정의 ([src/p720/types/p720.ts](file:///c:/dev/toy/lottoPGC/src/p720/types/p720.ts))**
   - `PredictorId` 유니온 타입에 새 ID 추가
2. **알고리즘 구현 및 레지스트리 등록 ([src/p720/algorithms/registry.ts](file:///c:/dev/toy/lottoPGC/src/p720/algorithms/registry.ts))**
   - `PensionPredictor` 인터페이스 구현 및 `PREDICTOR_LIST`, `PREDICTOR_MAP`, `PREDICTOR_PRESETS` 등록
3. **순수 통계 점수 목록 등록 ([src/p720/algorithms/ticketGenerator.ts](file:///c:/dev/toy/lottoPGC/src/p720/algorithms/ticketGenerator.ts))**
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
