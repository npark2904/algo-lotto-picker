# Phase 2 완료 보고 — 버그 B1·B2·B5·B6·B7

작성일 2026-12-11. 기준 문서: `doc/HANDOFF_PRO_AUTOMATION.md` 4절.

## 1. 필수 4종 결과

| 명령 | 결과 |
|---|---|
| `npm.cmd test -- --run` | 통과 (11개 파일, 95개) |
| `npm.cmd run build` | 통과, 경고 없음 |
| `npm.cmd run build:720pgc` | 통과, 경고 없음 |
| `npm.cmd run verify` | 통과 |

## 2. 버그별 처리

### B1. 참고 기간이 알고리즘 1개에만 반영됨
- `LottoPredictor.periodUsage?`(`PredictorPeriodUsage`) 추가.
- 새 파일 `src/algorithms/learningWindow.ts`: `resolveLearningDraws(ctx, minRounds)`(allDraws의 마지막 max(기간, 최소)회), `describePeriodUsage`(화면 표시 문구).
- emaMomentum(window 13), gapHazard(window 156: 간격 분포는 학습 구간, 현재 미출현은 전체 이력), markovSynergy(window 156: 전이 집계를 학습 구간으로 제한), meanReversion·hurstSpectral·personalCondenser(full).
- 3단계 알고리즘 목록 각 행에 "참고 기간 적용" / "참고 기간 적용(최소 156회)" / "전체 이력 사용" 표시(`.algo-period-badge`).
- gapHazard 이유 문구 "역대 평균 간격" → "학습 구간 평균 간격".
- 기존 테스트 중 두 알고리즘 점수를 고정한 것은 없어 기대값 갱신이 필요 없었다.

### B2. 자동 탐색 결과 적용 시 다른 구간으로 재계산
- 두 모달의 `onApplyRatio`·`onApplyCombo`에 마지막 선택 인자 `valEndRound?` 추가(기존 인자 순서 유지, p720 호출부 변경 없음). 모달은 실제 검증한 구간의 끝 회차를 넘긴다.
- `BacktestTab`: 캐시 키 `${idx}:${rounds}:${valEndRound ?? latestRound}`, `handleRun`의 `endRound` 인자, 적용 시 캐시가 없으면 같은 구간으로 재실행.
- 결과 영역에 "검증 구간 a~b회" 표시와, 끝 회차가 최신이 아닐 때 "최신 회차 기준으로 다시 실행" 버튼.
- 안내 문구의 "최근 N회차"를 실제 구간 표기로 바꿨다.

### B5. "상위 15개 적중"이 첫 용지 전략만 반영
- `top15PoolHits` = 용지별 자기 전략 상위 15개 적중 수를 용지의 고유 게임 수로 가중 평균(소수 넷째 자리까지). 전략이 하나면 기존 값과 같다.
- `BacktestRoundDetail.top15FirstSlipOnly?` 추가. 용지 전략이 둘 이상이면 팝오버에 "아래 번호는 첫 용지 전략 기준이며, 개수는 용지별 전략의 평균입니다." 표시. 표의 값은 정수가 아니면 소수 첫째 자리로 보인다.

### B6. 마킹이 없을 때 백테스트와 실제 생성의 규칙 차이
- `backtest.ts`: `createRoundRandomPersonalInput` 삭제. `resolveRoundMarking`(현재 마킹 또는 null), `personalInputWithoutMarking` 추가. 마킹이 없으면 모든 용지 전략에서 불운 역전을 빼고 평가한다.
- `strategyOptimizer.ts`도 같은 규칙으로 바꿨다(동치 테스트 유지 목적). 마킹이 없는 회차는 불운 역전을 뺀 프리셋으로 평가한다.
- 안내 문구를 "※ 마킹한 번호가 없어 불운 역전 알고리즘을 빼고 모의실험합니다."로 바꿨다. 기존 문구는 표시 조건이 불운 역전을 뺀 뒤의 가중치로 계산되어 실제로는 한 번도 보이지 않았다. 사용자가 고른 원래 가중치 기준으로 고쳤다.
- 무작위 마킹을 언급하던 기존 테스트 1개의 이름과 변수명을 새 동작에 맞게 바꿨다(검사 내용은 그대로 통과).

### B7. markovBlend 기본값 불일치
- 새 파일 `src/utils/defaults.ts`의 `DEFAULT_PARAMS`(markovBlend 0.7)를 `App.tsx`와 `purchasePlan.ts`가 함께 쓴다.

## 3. 추가한 테스트

`src/__tests__/phase2Bugfixes.test.ts` 10개:
- B1: 학습 구간 길이, 3m↔all에서 gapHazard·markovSynergy·emaMomentum 점수 변화와 meanReversion·hurstSpectral 불변, 156회 미만 기간끼리 같은 결과, 표시 문구.
- B5: 단일 전략일 때 기존 값과 같음, 두 전략일 때 가중 평균과 `top15FirstSlipOnly`.
- B6: 마킹 없는 균형 복합 = 불운 역전을 직접 뺀 균형 복합, `resolveRoundMarking`.
- B7: 기본값 0.7과 용지 커스텀 파라미터 기본값.

B2는 화면 로직이라 자동 테스트가 없다(이 저장소는 컴포넌트 테스트가 없음).

## 4. 문서와 다르거나 문서에 없던 판단

1. **B6의 manualPickHistory 처리**: 문서는 "현재 마킹도 없고 manualPickHistory에도 없으면"이라고 했다. 처음에는 "그 회차를 대상으로 한 기록"을 마킹으로 쓰게 했으나, 기존 테스트(`applies manualPickHistory strictly causally`)가 "대상 회차가 같은 기록은 추첨 뒤에 입력됐을 수 있으므로 그 회차에 쓰면 안 된다"를 고정하고 있어 되돌렸다. 최종 규칙은 실제 생성과 같다: **현재 마킹이 없으면 불운 역전을 뺀다.** 기록은 지금처럼 이전 회차들의 운 통계에만 쓴다.
2. **1단계 제외수(`personalInput.excluded`)**: 실제 생성과 비율 최적화기는 항상 적용하는데 백테스트와 조합 최적화기는 불운 역전을 쓸 때만 적용하고 있었다. 이번에 백테스트와 조합 최적화기도 항상 적용하게 맞췄다. 현재 화면에서는 이 값이 늘 빈 배열이라 실사용 영향은 없다.
3. **emaMomentum**: 헬퍼 교체로 "기간이 13회보다 짧으면 13회로 늘림"이 생겼다. 현재 가장 짧은 기간(3m)이 13회라 결과는 같다.

## 5. 다음 Phase로 넘긴 것

- 3단계(튜닝 모드) 백테스트는 아직 구매 계획을 무시한다(B3, Phase 3).
- 비율 최적화기의 검증(`onValidateItems`)은 여전히 "회차당 게임 수" 기준이다. 적용 직후 화면은 그 검증 결과(캐시)를 그대로 보여 주므로 수치는 같지만, 구매 계획 기준으로 바뀌는 것은 Phase 4(7.2)다.
