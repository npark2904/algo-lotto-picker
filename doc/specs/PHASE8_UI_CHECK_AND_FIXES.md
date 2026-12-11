# Phase 8 — 화면 확인과 미해결 이슈 정리

작성일 2026-12-11 · 상태: 진행 중 (2026-12-11 시작)

> 2026-12-11: 원래 Phase 7이었으나, 사용자가 3단계 개편([PHASE7_SIMPLIFY_AND_FAST_SEARCH.md](PHASE7_SIMPLIFY_AND_FAST_SEARCH.md))을 먼저 하기로 해서 Phase 8로 미뤘다. 개편으로 화면이 바뀌므로 TESTING.md도 개편 뒤 기준으로 다시 맞춘다. 기준 커밋은 Phase 7의 0번 항목으로 옮겼다. 7-A는 용지별 전략 제거(Phase 7 G2)로 대상이 없어졌다.

## 1. 목표

Phase 1~6에서 자동 테스트로 확인하지 못한 화면 동작을 사용자가 브라우저에서 확인한다. 확인에서 나온 실패와 보고서에 남은 알려진 이슈 두 개를 고친다. 이 단계가 끝나면 Phase 3~5의 화면 완료 기준이 모두 확인된 상태가 된다.

## 2. 범위

**하는 것**
- ~~Phase 1~6 기준 커밋~~ (2026-12-11 Phase 7의 0번 항목으로 완료)
- 사용자가 [../TESTING.md](../TESTING.md) 1~6절을 확인한다.
- 확인에서 실패한 항목을 고친다.
- 알려진 이슈 7-A, 7-B(3절)를 고친다.

**하지 않는 것**
- 운영 배포와 PHP 실행 확인 (Phase 10)
- 연금복권 개선 (Phase 9)
- 새 기능, 알고리즘 추가, 성능 개선 (실패 수정에 필요한 경우만 예외)
- `src/p720/` 수정

## 3. 현재 상태

### 7-A. 자동 용지별 배분: 검증과 적용의 불일치 — 폐기 (Phase 7 G2로 기능 제거)
- 검증: `src/analytics/strategyOptimizer.ts`의 `optimizeLottoStrategiesAsync`는 용지마다 `slip.customParams ?? opts.params`, `slip.customFilterConfig ?? opts.filter`로 백테스트한다.
- 적용: `src/components/PredictorTab.tsx`의 `applyOptimizedStrategies`는 `presetId`만 바꾸고 `customWeights`, `customEnabled`, `customParams`, `customFilterConfig`를 모두 지운다.
- 결과: 용지에 개별 파라미터나 필터가 있으면, 모달에 나온 검증 수치와 적용 뒤 실제 설정의 성적이 다르다.
- 출처: [PHASE4_REPORT](../phase_reports/PHASE4_REPORT.md) 3절 7항

### 7-B. 비교 목록 스냅샷 시점
- `src/components/BacktestTab.tsx`는 `result`가 바뀐 뒤 `useEffect`에서 `captureStrategySnapshot`으로 현재 설정을 잡는다.
- 백테스트가 도는 동안 사용자가 설정을 바꾸면, 결과는 시작 시점 설정으로 계산되고 스냅샷은 완료 시점 설정이 된다. 비교 목록의 "이 설정 적용"이 다른 설정을 되돌린다.
- 같은 effect는 최적화기 적용 직후의 결과도 다룬다(주석 참고). 고칠 때 이 경로가 깨지지 않아야 한다.
- 출처: [PHASE3_REPORT](../phase_reports/PHASE3_REPORT.md) 4절 3항

## 4. 할 일

1. ~~**기준 커밋**~~ 완료(Phase 7의 0번 항목). 원래 내용: Phase 1~6 변경(코드, 테스트, `doc/HANDOFF_PRO_AUTOMATION.md`, `doc/phase_reports/`)을 한 커밋으로 남긴다. `doc/last_chat.md`를 넣을지도 함께 묻는다.
2. **화면 확인**: 사용자가 TESTING.md 1~6절을 진행하고 결과를 알려 준다. 받은 결과는 WORKLOG에 적고, 통과한 항목은 PLAN의 Phase 3~5 체크박스를 체크한다.
3. **실패 수정**: 실패 항목마다 원인을 찾아 고친다. 자동 테스트로 재현할 수 있으면 테스트를 먼저 추가한다. 고친 뒤 해당 TESTING 절을 다시 확인해 달라고 요청한다.
4. ~~**7-A 수정**~~ 폐기: Phase 7 G2에서 용지별 전략을 없애므로 고칠 대상이 없다. 아래는 기록으로 남긴다.
   - `applyOptimizedStrategies`에서 `customWeights`, `customEnabled`만 지우고 `customParams`, `customFilterConfig`는 유지한다. 프리셋은 가중치와 사용 여부만 정하기 때문이다.
   - 반대 방향(검증에서도 지우기)은 사용자가 용지별로 정한 파라미터·필터를 말없이 버리므로 택하지 않는다.
   - 공유 파일이 아니므로 p720 영향은 없다. 구현 전에 이 방향을 사용자에게 한 번 확인한다(저장 상태 동작이 바뀜).
   - 테스트: 용지에 `customParams`가 있을 때, 최적화기가 보고한 hitRounds와 적용 후 계획으로 `runWalkForwardBacktest`를 돌린 결과가 같다.
5. **7-B 수정**: 백테스트를 시작할 때 설정 스냅샷을 잡아 두고, 결과가 들어오면 그 스냅샷을 결과와 짝지어 쓴다. 최적화기 적용으로 결과가 들어오는 경로는 적용한 설정을 스냅샷으로 넘긴다.
   - 테스트: 스냅샷을 만드는 부분을 순수 함수로 분리할 수 있으면 단위 테스트를 둔다. 분리가 어렵다면 TESTING.md에 확인 단계를 추가한다.
6. 검증 4종을 돌리고 문서(PLAN, WORKLOG, 이 명세 6절)를 갱신한 뒤 커밋한다.

## 5. 완료 기준

**자동 확인**
- (7-A 폐기)
- 7-B는 단위 테스트를 통과하거나, TESTING.md에 확인 단계가 추가되어 있다.
- 검증 4종(`npm.cmd test`, `npm.cmd run build`, `npm.cmd run build:720pgc`, `npm.cmd run verify`)이 통과한다.

**화면 확인 (사용자)**
- TESTING.md 1~6절이 모두 통과로 보고된다.
- PLAN의 Phase 3·4·5 화면 체크박스가 모두 체크된다.

## 6. 명세와 다르게 한 것

- 5번(7-B): 명세대로 고쳤다. 구현 방법을 적어 둔다.
  - `BacktestTab`은 결과와 스냅샷을 한 상태(`shown`)로 같이 바꾼다. 결과가 바뀐 뒤 스냅샷을 잡던 effect는 없앴다.
  - 보통 실행: `handleRun`이 시작할 때 현재 설정으로 스냅샷을 잡는다.
  - 자동 전략 찾기 결과 적용: 적용한 비율, 사용 여부와 App이 기록한 프리셋 id로 스냅샷을 만든다. 이를 위해 App의 `handleApplyTunedWeights`가 기록한 `activePreset`을 돌려준다(로또 전용 파일, prop 타입은 `string | void`).
  - 컴포넌트 테스트가 없어서 단위 테스트는 "실행 시작 때 잡은 스냅샷은 그 뒤 입력 객체가 바뀌어도 그대로"만 확인한다(`wizardMerge.test.ts`). 화면 확인은 TESTING 2절 5번과 3절 3번에 추가했다.
- 2번: TESTING.md를 Phase 7 개편 뒤 화면에 맞췄다. 문구는 코드에서 찾아 확인했다(예: 중단 버튼 이름 "탐색 중단").
