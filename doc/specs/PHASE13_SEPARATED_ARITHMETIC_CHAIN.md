# Phase 13 — 교정분리 연쇄 분석(`separatedChain`) 알고리즘 추가

작성일 2026-12-17 · 상태: 완료

## 1. 목표
교정분리수표 연산(같은 번호대 십의 자리 분리 덧셈·뺄셈), 회차 간 연쇄 간격수(사슬) 자동 탐색, 한 회차 건너뛰는 징검다리(뒤바뀜) 패턴, `9=0` 순환 동치 및 소진 제외수 감쇠를 결합한 신규 로또 예측 알고리즘 `separatedChain`을 추가한다. 기존 사용자의 저장 상태와 기본 생성 번호에 영향을 주지 않도록 기본 가중치 0(꺼짐)으로 등록한다.

## 2. 범위
- 하는 것:
  - `src/algorithms/separatedChain.ts` 구현 (`LottoPredictor` 인터페이스)
  - `src/types/lotto.ts`, `src/algorithms/registry.ts`, `src/utils/purchasePlan.ts`, `src/App.tsx`, `src/components/BacktestTab.tsx` 등록
  - `server/lottoService.mjs`, `php/lotto/api/lib/LottoService.php` 기본 가중치 키 추가
  - 기존 테스트(`phase2Bugfixes.test.ts`, `phase5Algorithms.test.ts` 등) 정합성 반영 및 신규 알고리즘 단위 테스트 추가
- 하지 않는 것:
  - 연금복권(`src/p720/`) 알고리즘 변경
  - DB 스키마 변경, 기존 프리셋 기본 가중치 변경

## 3. 현재 상태
- `src/algorithms/registry.ts`: 8종 알고리즘 등록 (`meanReversion`, `gapHazard`, `emaMomentum`, `markovSynergy`, `hurstSpectral`, `windowRule`, `analogSegment`, `personalCondenser`).
- `src/components/BacktestTab.tsx`의 `RATIO_SEARCH_DEFAULT_IDS`: 기본 꺼짐 연구 알고리즘(`windowRule`, `analogSegment`)을 제외하고 있다. `separatedChain`도 기본 꺼짐이므로 동일하게 제외한다.
- `server/lottoService.mjs`의 `getDefaultUserState()` 및 `php/lotto/api/lib/LottoService.php`의 `lotto_default_user_state()`가 허용 가중치 키 목록 역할을 한다.

## 4. 할 일
1. `src/types/lotto.ts`: `PredictorId` 유니온에 `'separatedChain'` 추가.
2. `src/algorithms/separatedChain.ts`:
   - `id: 'separatedChain'`, `name: '교정분리 연쇄 분석'`, `shortName: '교정분리 연쇄'`, `defaultWeight: 0`, `periodUsage: { kind: 'window', minRounds: 30 }`.
   - 화면 문구 금지어("정확도 향상", "당첨 보장", "회수율 상승") 미사용.
   - 이력이 30회 미만이면 `neutralResult` 반환.
   - **교정분리 연산**: 로또 색상 구간 기준 `colorBase(x) = Math.floor((x - 1) / 10) * 10` (`0, 10, 20, 30, 40`). 두 수 `(a, b)`에 대해 일반 차(`|a - b|`), 같은 구간(`colorBase` 동일 & `> 0`)일 때 교정분리 덧셈(`a + b - D`)과 교정분리 뺄셈(`|a - b| + D`), 그리고 `0`구간+`10`구간 교차 덧셈(`a + b`)을 관계 간격수 `k (1..45)`로 매핑.
   - **연쇄 간격수(사슬) 탐색**: 학습 구간(`resolveLearningDraws(ctx, 30)`, 최대 최근 120회)에서 직전 4회 전이의 연속성·강도를 구간 평균/표준편차 대비 z-score로 평가해 상위 활성 간격수 `k`를 인과적으로 추출.
   - **징검다리(뒤바뀜) 패턴**: 2회 전(`sub[m-2]`) 내부에서 유독 강했으나 직전 회차(`sub[m-1]`)에서 이어지지 않은 내부 간격수 `k`를 찾아 `sub[m-2]` 원소 및 `k`-연결 대상에 가산.
   - **9=0 순환 동치 및 소진 감쇠**: 활성 간격수와 `±9` 공명 반영, 직전 전이에서 이미 연쇄 종착지로 소진된 `sub[m-1]` 번호에 소폭 감쇠 적용.
   - `normalizeScoresTo100`으로 `5~98` 정규화, 각 번호별 한국어 `reasons` 생성, 1회 평가 50ms 이내 보장.
3. `src/algorithms/registry.ts`: `PREDICTOR_LIST`, `PREDICTOR_MAP`, 단독 프리셋 `only-separatedChain` 추가 및 기존 모든 프리셋 `weights`/`enabled`에 `separatedChain: 0 / false` 추가.
4. `src/utils/purchasePlan.ts`: `PREDICTOR_IDS`에 `'separatedChain'` 추가.
5. `src/App.tsx`: `DEFAULT_WEIGHTS`, `DEFAULT_ENABLED`, `activeParts` 약칭(`['separatedChain', '교정분리']`) 추가.
6. `src/components/BacktestTab.tsx`: `RATIO_SEARCH_DEFAULT_IDS` 필터에 `separatedChain` 제외 추가.
7. `server/lottoService.mjs` & `php/lotto/api/lib/LottoService.php`: 기본 `weights`에 `separatedChain` (`0`) 추가 (PHP 7.0 문법 준수).
8. `src/__tests__/`:
   - `phase2Bugfixes.test.ts` 기간 배지 기대값에 `separatedChain: '참고 기간 적용(최소 30회)'` 반영.
   - `algorithms.test.ts`, `phase9bBaseline.test.ts` 등 `PredictorWeights`/`PredictorEnabledMap` 리터럴에 `separatedChain` 추가(타입 오류 방지).
   - `src/__tests__/separatedChain.test.ts` 작성: 점수 범위(5~98), 결정성, 짧은 이력(<30회) 중립(50), 인과성(미래 회차 변경 시 과거 평가 불변), 교정분리/징검다리 반응, 서버·PHP 기본 키 일치, 50ms 이내 성능 검증.

## 5. 완료 기준
- `npm.cmd test -- --run` 전체 통과
- `npm.cmd run build` 통과
- `npm.cmd run build:720pgc` 통과
- `npm.cmd run verify` 통과

## 6. 명세와 다르게 한 것
- (구현 완료 후 채움)
