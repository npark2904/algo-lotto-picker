# 작업 일지

최신 항목이 위에 온다. 각 항목은 "한 일 / 결과·발견 / 다음 할 일"로 쓴다. 같은 날짜 안에서도 최신 항목을 위에 둔다.

---

## 2026-12-11

### Phase 7-4 G3 고정수·제외수·중복 허용을 2단계로 이동

**한 일**
- 2단계 용지 카드마다 아래를 넣었다. 위치는 5줄 미리보기 아래, "구성/초기화" 줄 위다.
  - "고정수", "제외수" 버튼. 누르면 기존 `SlipNumberModal`이 열린다.
  - "다른 용지와 같은 번호 허용" 스위치. 예전 문구는 "다른 세트와"였는데, 실제 동작(용지 사이 중복 허용)에 맞게 "다른 용지와"로 바꿨다.
- 2단계 설명에 고정수·제외수를 정할 수 있다는 문장을 더했다.
- 3단계의 "용지별 설정" 카드를 없앴다.
  - `SlipSettingsCard.tsx`를 지웠다.
  - `BacktestTab`에서 그 카드를 위해 받던 prop 2개(`onOpenSlipNumberModal`, `onToggleSlipAllowDuplicate`)를 뺐다.
  - 그 카드에서만 쓰던 CSS 4개(`bt-plan-slip-compact`, `bt-slip-group-pill`, `bt-slip-numbers-compact`, `bt-collapse-toggle`)를 지웠다. 연금복권이 `app.css`를 import하지만 이 클래스는 쓰지 않는다.
- 4단계 설명을 "2단계 구매 계획과 3단계에서 정한 전략·번호 배치로 계산된 최종 추천 번호"로 고쳤다.
- 저장 필드는 그대로라 저장 상태 호환 작업은 없다.
- 문서 갱신: PROJECT_OVERVIEW(4.2절, 구조), TESTING 1·3절, PLAN.

**결과·발견**
- 검증 4종이 통과했다.
  - 테스트: 16개 파일, 139개 통과
  - build: 경고 없음, 메인 청크 433.5kB
  - build:720pgc, verify 통과
- 이제 3단계에는 원클릭 자동 설정, 점수 전략, 번호 배치, 검증 카드만 남는다.

**다음 할 일**
- 5번: 정리된 3단계 구성을 사용자에게 보여 주고, 단계를 나눌지 묻는다.

### Phase 7-3 G2 로또 용지별 전략·자동 용지별 배분 제거

**한 일**
- 화면에서 뺀 것
  - 용지별 설정 카드의 전략 드롭다운과 "자동 용지별 배분" 버튼, 그 모달(`StrategyOptimizerModal` 호출)
  - 용지별 커스텀 전략 모달
  - 새 용지·복제 용지에 현재 프리셋을 찍어 두던 동작. 이제 새 용지는 항상 점수 전략을 따른다.
- 지운 파일: `components/StrategyDropdown.tsx`(로또 전용)
- `components/StrategyEditorModal.tsx`는 점수 전략 카드가 쓰는 `StrategyAdvancedPanel`만 남기고 `StrategyAdvancedPanel.tsx`로 이름을 바꿨다.
- 비교 목록 스냅샷(`utils/strategySnapshot.ts`)은 용지별 전략을 더 이상 담지 않는다. 비교 목록은 메모리에만 있어서 따로 옮길 데이터가 없다.
- 불러오기: `migrateLoadedUserState`가 용지마다 `resetSlipStrategies`를 적용한다. 전략 필드만 지우고, 고정수·제외수·줄 그룹·중복 허용·배치는 그대로 둔다.
- 남긴 것(명세대로): 백테스트·번호 생성 엔진의 용지별 필드 처리, 로또 `analytics/strategyOptimizer.ts`와 그 테스트, 공유 `StrategyOptimizerModal`. 공유 Worker 클라이언트가 import하므로 Phase 9에서 연금복권과 함께 정리한다.
- 테스트: `phase7Simplify.test.ts`에 2개를 더했다. 불러온 뒤 필드가 정리되는지, 그리고 정리된 계획의 백테스트가 전략 필드 없이 쓴 같은 계획과 같은지 본다. `wizardMerge.test.ts`의 스냅샷 테스트는 "용지는 복원하지 않는다"로 바꿨다.
- 문서 갱신: PROJECT_OVERVIEW(4.1·4.2·4.5절), TESTING 3·4절, ALGORITHM_ARCHITECTURE, ALGORITHM_EXTENSION_GUIDE, PLAN.

**결과·발견**
- 검증 4종이 통과했다.
  - 테스트: 16개 파일, 139개 통과
  - build: 경고 없음, 메인 청크 435.3kB (전 473.8kB)
  - build:720pgc, verify 통과
- 작업 중 실수 하나를 타입 검사에서 잡았다. `PredictorTab`에서 프리셋 계산 몇 줄을 지우려다 그 아래 직감 번호 마킹 핸들러와 `normalizedPlan` 등 약 150줄까지 함께 지웠다. 커밋 전 HEAD에서 그 블록을 그대로 되살렸고, 최종 diff는 용지별 전략 코드만 지운다.
- 쓰지 않게 된 `BacktestTab`의 `isPremium` prop도 뺐다(자동 용지별 배분 버튼에만 쓰였다).

**다음 할 일**
- 4번 G3: 고정수·제외수·중복 허용을 2단계 용지 카드로 옮기고 `SlipSettingsCard.tsx`를 지운다.

### Phase 7-2 G1 알고리즘 성적표·자동 적응 제거

**한 일**
- 화면에서 뺀 것
  - 성적표 패널(`AlgorithmScoreboardPanel`)
  - "성적표대로 맞추기", "매주 자동 적응" 버튼과 "자동 적응 중" 배너, 슬라이더 잠금
  - 관련 CSS
- 코드에서 뺀 것
  - `App`·`PredictorTab`·`BacktestTab`의 adaptive 분기
  - 백테스트 엔진의 `adaptive` 옵션과 이제 쓰지 않는 `usesRoot` 필드
- 지운 파일: `analytics/algorithmScoreboard.ts`, `analytics/adaptiveWeights.ts`, `hooks/useAdaptiveStrategy.ts`, `components/AlgorithmScoreboardPanel.tsx`
- `phase5Adaptive.test.ts`는 성적표·자동 적응 테스트만 빼고 `phase5Algorithms.test.ts`로 이름을 바꿨다. 새 알고리즘 테스트와 저장 상태 호환 테스트는 그대로 남겼다.
- 저장 상태 호환 함수 `utils/userStateMigration.ts`를 새로 만들었다. `App.applyLoadedUserState`가 불러올 때 이 함수를 거친다. `'adaptive'`는 `'custom'`으로 바뀌고, 비율은 그대로 남는다. 테스트는 `phase7Simplify.test.ts`에 있다.
- 문서를 갱신했다: PROJECT_OVERVIEW, ALGORITHM_ARCHITECTURE(1.5절은 제거 기록만 남김), ALGORITHM_EXTENSION_GUIDE, TESTING 4·5절, PLAN.

**결과·발견**
- 검증 4종이 통과했다.
  - 테스트: 16개 파일, 137개 통과. 성적표·자동 적응 테스트가 빠지고 호환 테스트 2개가 늘었다.
  - build: 경고 없음, 메인 청크 473.8kB (전 약 483kB)
  - build:720pgc, verify 통과
- 실수 하나를 바로잡았다. 측정 커밋에 G1의 파일 삭제·이름 변경(미리 `git rm`/`git mv`로 스테이징해 둔 것)이 함께 들어갔다. push 전이라 `git reset --soft`로 되돌리고 두 커밋으로 다시 나눴다. 앞으로 커밋 전에 `git diff --cached --name-status`로 스테이징 내용을 확인한다.

**다음 할 일**
- 3번 G2: 로또 용지별 전략·자동 용지별 배분 제거

### Phase 7-1 자동 전략 찾기 속도 기준 측정

**한 일**
- `scripts/research/ratio_search_bench.ts`를 만들었다. 실제 `optimizeLottoRatiosAsync`를 Node 단일 스레드로 돌린다.
  - 측정 조건: K=5·6·7, 5게임·30게임, 학습 50회, 분산 배치 후보 28개
  - 단계별 시간, 알고리즘별 사전 계산 시간, 회차당 서로 다른 후보 번호 집합 수를 잰다.
  - 결과는 [ratio_search_bench_report.md](../scripts/research/ratio_search_bench_report.md)에 있다.
- 사용자 확정을 명세에 반영했다: G5 허용 오차 0.5%p, G2 로또 전용 파일 삭제.

**결과·발견**
- 기본값(K=5, 30게임)은 318초, 5게임은 47초다. K=7·30게임은 340초다.
- 시간의 95% 이상이 탐색이다. 새 알고리즘의 사전 계산(각 0.17초)은 원인이 아니다.
- K=7이 느린 이유는 캐시 적중률(약 51%, K=5는 82%)이 낮기 때문이다. 평가 후보 수는 K=7이 K=5보다 적다.
- 30게임은 배치 한 번에 약 3.3ms가 들어 5게임보다 약 7배 느리다. 30게임에서는 분산 배치 계산 자체가 병목이다.
- G6은 병렬화를 먼저 하고, 그다음 `spreadArrangeGames` 프로파일링(결과 동일 유지)을 하기로 명세에 적었다.
- PLAN 위험 표의 "비율 탐색 약 28초"는 30게임 기본값에는 맞지 않는다. 브라우저 기준은 G6 후에 다시 잰다.

**다음 할 일**
- 2번 G1(성적표·자동 적응 제거) 검증과 커밋

### Phase 1~6 기준 커밋, 단계 재배치

**한 일**
- 사용자 요청으로 Phase 1~6의 미커밋 변경을 한 커밋으로 남겼다(Phase 7의 0번 항목).
  - 70개 파일: 코드, 테스트, HANDOFF, 단계 보고서, `scripts/research/`, `doc/last_chat.md`
  - 이 커밋 전에 검증 4종을 다시 돌리지는 않았다. 마지막 확인은 Phase 6 보고서 기준이다.
- 사용자 결정을 PLAN과 명세에 반영했다.
  - 용지별 전략은 로또에서만 먼저 없앤다.
  - 연금복권은 Phase 9에서 다시 분석하고 Phase 7 개선을 적용한다.
  - 모든 단계가 끝나기 전에는 배포하지 않는다. 운영 배포는 Phase 10이다.

**결과·발견**
- 커밋 전에 미커밋 파일 전체에서 이메일, 비밀번호, FTP·토큰 패턴, 운영 도메인을 검사했다. 나온 것이 없다.
- 1번 측정의 목적: G6 기준값과 병목 찾기다. G8(원클릭) 결정에는 G6 이후의 측정값을 쓴다.

**다음 할 일**
- 1번 자동 전략 찾기 속도 기준 측정
- 사용자 확인: G5 허용 오차 0.5%p, G2 파일 삭제

### 3단계 개편 목표 정리와 Phase 7 재정의

**한 일**
- 사용자가 3단계(전략·검증)를 직접 써 보고 지적한 문제를 코드로 확인했다. 문제는 세 가지다.
  - 설정할 것이 많다.
  - 문구가 어렵다.
  - 원클릭 자동 설정이 최적을 찾지 않는 것 같다.
- 사용자 결정에 따라 개선 목표 G1~G8을 정하고 명세 [PHASE7_SIMPLIFY_AND_FAST_SEARCH.md](specs/PHASE7_SIMPLIFY_AND_FAST_SEARCH.md)를 썼다.
- 원래 Phase 7(화면 확인)은 Phase 8로, 운영 배포는 Phase 9로 미뤘다. 원래 명세 파일은 `PHASE8_UI_CHECK_AND_FIXES.md`로 이름을 바꿨다.
- 모바일 Web Worker 제약(iOS·Android)을 조사했다.
- 명세 검토를 서브에이전트(Fable 5.2, high)에게 맡겼다.

**결과·발견**
- 원클릭 자동 설정의 동작
  - 미리 만든 프리셋 약 11~13개, 내 저장 프리셋, 현재 비율만 학습 50회로 비교한다.
  - 자동 전략 찾기(비율 탐색)와 자동 용지별 배분은 실행하지 않는다. 적용하면 용지별 전략을 지운다.
  - 배치 크기는 과거 성적이 아니라 무작위 추첨 확률로 정한다.
- 자동 전략 찾기에서 "단독 알고리즘보다 검증 성적이 낮은 조합이 1순위"로 나오는 현상
  - 탐색 누락이 아니다. 단독 100% 조합은 두 탐색 모드에서 모두 평가된다.
  - 1순위는 학습 구간으로 정하고, 검증 구간은 순위에 쓰지 않는다. 수천 개 후보를 50회로 비교해서 생긴 과적합으로 판단했다.
- 알고리즘을 6개 이상 고르면 5% 완전 탐색이 아니라 2단계(10%→5%) 탐색이 된다. 조합 수는 K=5에서 10,626, K=6에서 53,130, K=7에서 230,230이다.
- 분산 배치에서는 용지별 전략이 당첨 가능성에 주는 이점이 거의 없다. 사용자가 용지별 전략 제거를 결정했다(G2). 이에 따라 7-A는 폐기했다.
- 모바일 Web Worker
  - iOS는 `hardwareConcurrency`가 4 또는 8로 고정된다(iPhone은 4).
  - iOS·Android 모두 Worker 개수의 공식 상한은 확인되지 않았다.
  - 실제 제약은 고성능 코어 수, 발열, 백그라운드 탭 제한이다.
- 서버 계산은 택하지 않았다. 닷홈 PHP 7.0 공유 호스팅이라 스레드가 없고 실행 시간이 제한된다.
- p720은 `analytics/ratioOptimizer`의 벡터 생성 함수 4개와 `optimizerWorkerClient`를 공유한다. 병렬화는 새 export로 추가해야 한다.

- 서브에이전트 검토 판정은 "조건부 타당"이다. 명세 7절에 정리하고 본문에 반영했다.
  - G2 필드 제거는 `App.tsx` 로드 경계에서만 한다. `normalizePurchasePlan`은 백테스트 엔진도 부른다.
  - 가지치기는 보류한다. G7 밴드, 단독 기준선, Tier 평균과 충돌하고 이득도 작다.
  - G5는 몬테카를로 잡음 때문에 허용 오차가 필요하다.
  - G7 밴드는 고정 2회 대신 표준편차에 비례하게 정한다.
  - 기본값 K=5(전수 10,626개)가 K=6·7보다 평가 후보가 많다. 앞서 사용자에게 "알고리즘 수가 늘면 계산량이 크게 는다"고 한 설명은 틀렸다.

**다음 할 일**
- 사용자 확인
  - Phase 1~6 기준 커밋
  - G5 허용 오차 0.5%p
  - G2에서 `SlipSettingsCard.tsx` 등 파일 삭제
- 승인 뒤 속도 기준 측정부터 시작한다.

### 개발 문서 체계 정리 (Phase 0)

**한 일**
- `CLAUDE.md`(작업 규칙), `doc/PLAN.md`, `doc/WORKLOG.md`, `doc/specs/`, `doc/TESTING.md`를 만들었다.
- 기존 HANDOFF 문서와 Phase 1~6 보고서를 읽고, 계획·위험·남은 일을 PLAN으로 옮겼다.
- 다음 단계인 Phase 7(화면 확인과 미해결 이슈) 명세를 작성했다.
- TESTING.md에 넣은 화면 문구("다시 섞기", "최신 회차 기준으로 다시 실행", 마킹 안내, 자동 적응 표시)가 실제 코드에 있는지 확인했다.

**결과·발견**
- Phase 1~6은 코드와 자동 테스트까지 끝났지만, 브라우저 확인은 한 번도 하지 않았다. Phase 3~5의 화면 완료 기준이 남아 있다.
- Phase 1~6의 변경(약 60개 파일)이 아직 커밋되지 않았다. 이번 커밋에는 새 문서 파일만 넣었다.
- 새 커밋 규칙(작업마다 커밋)이 HANDOFF 9절의 "커밋은 하지 않는다"와 충돌한다. CLAUDE.md에 새 규칙이 우선한다고 적었다.
- 알려진 이슈 두 개를 Phase 7 범위에 넣었다. 7-A는 자동 용지별 배분의 `customParams` 불일치, 7-B는 비교 목록 스냅샷 시점이다.
- 로컬에 PHP가 없다. `sqlite3`는 PATH에 있다. PHP 정규화 실행 확인은 Phase 8로 미뤘다.
- HANDOFF가 대체한다고 적은 `doc/HANDOFF_COVERAGE_AND_BUGFIX.md`는 저장소에 없다.

**다음 할 일**
- 사용자 결정: Phase 1~6 코드를 기준 커밋으로 남길지, `doc/last_chat.md`를 커밋에 넣을지.
- 사용자: `doc/TESTING.md` 1~6절을 확인하고 결과를 알려 준다.
- 7-A의 수정 방향(적용할 때 `customParams`·`customFilterConfig` 유지)을 사용자에게 확인한 뒤 구현한다.

### Phase 1~6 구현 (기존 보고서 요약)

이 일지를 만들기 전의 작업이다. 자세한 내용은 `doc/phase_reports/PHASE1~6_REPORT.md`에 있다.

**한 일**
- Phase 1: 분산 배치 엔진, 당첨 회차 지표, 서버 정규화의 필드 유실 버그 수정
- Phase 2: 버그 B1·B2·B5·B6·B7 수정
- Phase 3: 마법사 5단계를 4단계로 줄이고, 번호 배치 카드와 검증 카드 추가
- Phase 4: PRO 자동화 4종, 최적화기 조합 생성 경로 통일
- Phase 5: 새 알고리즘 `windowRule`·`analogSegment`, 알고리즘 성적표, 자동 적응
- Phase 6: PROJECT_OVERVIEW 등 기존 문서 갱신

**결과·발견**
- 테스트 15개 파일 144개가 통과했다. build, build:720pgc, verify도 모두 통과했다.
- 분산 배치 실측: 30게임·풀 45에서 회차 당첨 확률 58.5%. 실데이터에서는 분산 55%, 집중 14%.
- 명세와 다르게 구현한 것
  - B6은 "현재 마킹이 없으면 불운 역전 제외"로 구현했다.
  - 분산 배치 캐시 키에 앞 용지들의 선택을 넣었다. 그래서 같은 시드에서도 고르는 조합이 Phase 1과 일부 다를 수 있다.
  - 자동 적응 결과를 `weights`에 저장한다.
- 브라우저 확인은 하지 않았다. 환경에서 브라우저를 띄울 수 없었다.

**다음 할 일**
- 화면 확인과 남은 이슈 정리 → Phase 7
