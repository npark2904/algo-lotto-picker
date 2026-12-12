# lottoPGC 개발 계획

마지막 갱신: 2026-12-12

## 현재 단계

**Phase 9 — 연금복권 재분석과 개선 적용** (명세: [specs/PHASE9_P720_ANALYSIS_AND_IMPROVEMENTS.md](specs/PHASE9_P720_ANALYSIS_AND_IMPROVEMENTS.md), I1~I5 코드·검증 완료, 연금복권 화면 PC 자동 확인 완료. Phase 8은 2026-12-12 완료)

- 2026-12-11: Phase 7 코드 작업을 마쳤다(G6 병렬화로 30게임 기본값 Node 264초 → 91초). Phase 8에서 7-B(비교 목록 스냅샷 시점)를 고쳤다. 사용자 위임으로 Claude가 PC Chrome을 조작해 TESTING 1~6절을 확인했고(자동 전략 찾기 브라우저 2분 4초, G6 목표 달성), 찾은 화면 문제와 개발 서버 저장 파일 손상 버그를 고쳤다. 다음은 사용자의 휴대폰 실기기 확인(TESTING 8절)과 G8 결정이다.
- 2026-12-12: 휴대폰에서 30게임 자동 전략 찾기 2분 30초, G8은 "지금대로 유지"로 결정. 자동 전략 찾기 창의 "구매 계획 기준" 줄과 구간 겹침 경고를 뺐다. 휴대폰에서 앱을 갔다 오면 새로고침되는 현상은 개발 서버 HMR 연결이 원인이라 `DEV_NO_HMR=1` 옵션을 넣었다. 사용자가 휴대폰에서 새로고침이 사라진 것을 확인했고, 임시 계정·서버를 정리해 Phase 8을 마쳤다.
- 2026-12-12: Phase 9 연구 R0~R6을 마쳤다. 점수 전략은 무작위와 구별되지 않았고(Holm 보정 p 0.99 이상), 번호 배치(끝 1·2자리 덮기)는 현재 생성기가 이론 최대에 못 미쳐 개선이 확실하다. Fable 중간 effort 검토를 두 차례(연구 계획, I2~I4 설계) 받아 명세에 반영했다. 구현은 사용자 승인 뒤 시작한다.
- 2026-12-12: 사용자 승인(PRO 버튼은 일반 사용자에게 숨김 조건)으로 I1~I5를 구현했다. 끝 1·2자리 덮기 부족분 0, 자동 전략 찾기 4워커 병렬(173.7초 → 51.1초, 결과 동일), 마법사 4단계. 다음은 연금복권 화면 확인(TESTING 6절)이다.
- 사용자 확정(2026-12-11): G5 허용 오차 0.5%p, G2 로또 전용 파일 삭제.
- 단계 순서: 7 로또 개편 → 8 로또 화면 확인 → 9 연금복권 재분석·개선 적용 → 9B 로또 시간 감쇠·고배당 옵션 → 10 운영 배포. (9B는 2026-12-12 사용자 지시로 추가)
- 모든 단계가 끝나기 전에는 배포하지 않는다(사용자 결정).

---

## 1. 목표

- 로또 6/45 당첨 이력을 분석하고, 사용자가 정한 전략과 구매 계획에 맞춰 번호를 만들어 주는 웹 앱이다. 같은 저장소에서 연금복권 720+ 앱(`src/p720/`)도 빌드한다.
- **핵심 지표: 당첨 회차 수.** 최근 30회차 백테스트에서 5등 이상(3개 이상 일치)이 1게임이라도 나온 회차의 수다.
- **기대치**: 1~1,253회 실험에서 22종 점수 전략은 모두 무작위와 구별되지 않았다. 결과를 바꾸는 것은 번호 배치 구조(분산 배치)뿐이다. 30게임 기준 회차 당첨 확률이 11~14%에서 52~59%로 오른다. 이것은 "자주 소액 당첨"이 되도록 배치를 바꾸는 효과이고, 당첨 번호를 더 잘 맞히는 것이 아니다. 화면과 문서도 이 범위 안에서만 말한다.
- **제품 원칙**: 결과에 영향을 주는 설정은 모두 무료 사용자가 직접 조작할 수 있다. PRO는 같은 설정을 자동으로 찾아 넣어 줄 뿐이다.

## 2. 구조

```
src/
  algorithms/   점수 알고리즘 8종, registry(목록·프리셋·저장 상태 보정),
                spreadArrangement(분산 배치), ticketGenerator(PlanArranger), learningWindow
  analytics/    backtest(인과 워크포워드), roundHitProbability, planRoundEvaluator,
                ratioOptimizer(p720 공유), strategyOptimizer,
                autoArrangement, autoSetup
  components/   마법사 4단계 카드(StrategyScore/Arrangement/SlipSettings/Backtest),
                ProActionButton, AutoSetupModal, 최적화 모달(p720 공유)
  hooks/        useArrangementMetric, useAutoArrangement
  workers/      최적화기 Web Worker
  utils/        purchasePlan(정규화), defaults, strategySnapshot, secureRng
  p720/         연금복권 앱 (로또 작업에서 수정 금지)
php/lotto/api, php/720pgc/api   운영 API (PHP 7.0 + SQLite): draws, sync, entropy, user-state
server/*.mjs    개발 서버용 Node 미들웨어 (모의 API·모의 인증)
scripts/        verify, build-release, deploy-ftp, sync-p720-draws, research/
.github/workflows/  주간 당첨 번호 동기화 (로또: 토 21:00 KST, 연금: 목 19:10 KST)
```

- 빌드 타깃: `APP_TARGET`으로 고른다. lotto(기본, `/lotto/`)와 720pgc(`/720pgc/`)가 있다.
- 배포: `npm.cmd run build:release`로 `release/`를 만들고, `npm.cmd run deploy:ftp`로 닷홈에 올린다. 배포는 사용자가 요청할 때만 한다.
- 자세한 설명: [PROJECT_OVERVIEW.md](PROJECT_OVERVIEW.md)

## 3. 기술 선택

| 영역 | 선택 | 이유 | 메모 |
|---|---|---|---|
| 프론트엔드 | React 18 + TypeScript(strict) + Vite 6 | 문서화된 근거 없음 | 차트는 SVG로 직접 그림, 아이콘은 lucide-react |
| 무거운 계산 | Web Worker | 최적화기 탐색이 수십 초~수 분 걸려 화면이 멈추지 않게 하려고 | 비율 탐색 30게임 기본값은 Node 단일 스레드 318초 (Phase 7-1 측정) |
| 테스트 | Vitest 2, node 환경 | 문서화된 근거 없음 | `src/__tests__/*.test.ts`만 실행, 컴포넌트 테스트 없음 |
| 운영 서버 | PHP 7.0 + SQLite, 닷홈 FTP 배포 | 문서화된 근거 없음. 호스팅(닷홈) 제약으로 추정 | PHP 7.0 문법만 허용, DB 스키마 변경 금지 |
| 개발 서버 | Vite + Node 22 ESM 미들웨어 | 운영 PHP 없이 로컬에서 API·인증을 흉내 내려고 | `server/authMockService.mjs`가 모의 인증 |
| 인증 | 공용 인증 서버 `dothome-auth` 연동 | 여러 앱이 회원을 공유 | PRO 판정은 화면에서만 (서버 강제는 범위 밖) |
| 번호 생성 난수 | `crypto.getRandomValues`와 NIST Beacon을 XOR | 문서화된 근거 없음 | 테스트·백테스트·분산 배치는 재현을 위해 시드 고정 |
| 당첨 번호 동기화 | GitHub Actions가 운영 API의 `sync`를 호출 | 서버에 cron이 없어도 매주 갱신하려고(추정) | 빌드·배포는 하지 않음 |
| 명령 실행 | `npm.cmd` | PowerShell 실행 정책 때문 | `&&` 대신 명령을 하나씩 실행 |

## 4. 단계별 할 일

체크 기준: 완료 기준을 실제로 확인한 항목만 체크한다. 화면 확인 항목은 사용자가 확인한 뒤 체크한다.

### Phase 0 — 개발 문서 체계 ✅
- [x] CLAUDE.md, PLAN, WORKLOG, specs, TESTING 작성
- 완료 기준: 다섯 문서가 있고, 현재 단계와 다음 할 일이 문서만 보고 파악된다.

### Phase 1 — 분산 배치 엔진, 당첨 회차 지표, 서버 필드 보존 ✅ (코드)
명세: [HANDOFF 3절](HANDOFF_PRO_AUTOMATION.md) · 보고: [PHASE1_REPORT](phase_reports/PHASE1_REPORT.md)
- [x] `ArrangementConfig`, 당첨 회차 지표(`winCount`, `hitRounds`, `nullStats`) 타입과 정규화
- [x] 서버 정규화(PHP, Node)에서 고정수·제외수·배치 설정이 사라지는 버그 수정
- [x] 분산 배치(`spreadArrangement.ts`), 회차 당첨 확률(`roundHitProbability.ts`)
- [ ] PHP 정규화 실행 확인 (로컬에 PHP가 없어 정적 검사만 함) → Phase 10
- 완료 기준: 무작위 점수·고유 30게임·풀 45에서 회차 당첨 확률 55% 이상(실측 58.5%). 실데이터 최근 200회에서 분산 45% 이상(실측 55%), 집중 25% 이하(실측 14%). 100회차 백테스트가 5초 안(실측 0.9초).

### Phase 2 — 버그 B1·B2·B5·B6·B7 ✅
명세: [HANDOFF 4절](HANDOFF_PRO_AUTOMATION.md) · 보고: [PHASE2_REPORT](phase_reports/PHASE2_REPORT.md)
- [x] B1 참고 기간 반영, B5 용지별 가중 평균, B6 마킹 없으면 불운 역전 제외, B7 기본 파라미터 통일
- [x] B2 검증 구간 캐시 키·적용 함수 (자동 테스트 없음, 화면 확인은 Phase 8)
- 완료 기준: B1·B5·B6 단위 테스트 통과. B2는 모달에서 본 검증 수치와 적용 직후 화면 수치가 같다.

### Phase 3 — 마법사 4단계 통합과 수동 도구 (코드 ✅, 화면 미확인)
명세: [HANDOFF 5절](HANDOFF_PRO_AUTOMATION.md) · 보고: [PHASE3_REPORT](phase_reports/PHASE3_REPORT.md)
- [x] 5단계 → 4단계, 백테스트를 구매 계획 기준 하나로 통합
- [x] 번호 배치 카드(풀 크기 슬라이더, 확률 지표), 검증 카드(당첨 회차, 비교 목록), 다시 섞기
- [x] 같은 설정이면 검증 카드 결과 = `runWalkForwardBacktest` 결과 (테스트)
- [x] 4단계 흐름이 데스크톱과 모바일에서 끝까지 동작 (화면 확인) — 2026-12-11 Claude 자동 브라우저 확인(PC Chrome, 데스크톱·390px). 휴대폰 실기기는 TESTING 8절
- [x] 게임 수를 바꾸면 지표가 다시 계산됨 (화면 확인) — 2026-12-11 자동 브라우저 확인
- [x] 새로고침 후 배치 설정·고정수·제외수 유지 (화면 확인) — 2026-12-11 자동 브라우저 확인

### Phase 4 — PRO 자동화 (코드 ✅, 화면 미확인)
명세: [HANDOFF 7절](HANDOFF_PRO_AUTOMATION.md) · 보고: [PHASE4_REPORT](phase_reports/PHASE4_REPORT.md)
- [x] 최적화기 조합 생성 경로 통일, 동치 테스트 (`optimizerPlanEquivalence.test.ts`)
- [x] 자동 전략 찾기, 자동 용지별 배분, 자동 배치 맞춤, 원클릭 자동 설정, 잠금 버튼
- [x] PRO 계정: 네 버튼이 동작하고 결과가 수동 컨트롤에 반영됨 (화면 확인) — 남은 두 버튼(원클릭 자동 설정, 자동 전략 찾기) 2026-12-11 자동 브라우저 확인. 자동 배치 맞춤·자동 용지별 배분은 Phase 7에서 제거
- [x] 비PRO 계정: 버튼이 잠금이고 눌러도 설정이 바뀌지 않음 (화면 확인) — 2026-12-11 자동 브라우저 확인
- [x] p720의 두 최적화 모달이 예전 제목·동작 그대로 (화면 확인) — 2026-12-11 자동 브라우저 확인(비율 찾기 실행까지)

### Phase 5 — 새 알고리즘, 성적표, 자동 적응 (코드 ✅, 화면 미확인)
명세: [HANDOFF 8절](HANDOFF_PRO_AUTOMATION.md) · 보고: [PHASE5_REPORT](phase_reports/PHASE5_REPORT.md)
- [x] `windowRule`, `analogSegment` 알고리즘과 테스트 (점수 범위·결정성·50ms 이내)
- [x] 알고리즘 성적표(무료), 성적표대로 맞추기·매주 자동 적응(PRO)
- [x] ~~성적표·자동 적응 화면 동작~~ (Phase 7 G1에서 기능 제거)
- 명세와 다른 구현: 자동 적응 결과를 `weights`·`enabledMap`에 저장한다(보고서 3절 1항).

### Phase 6 — 기존 문서 갱신 ✅
- [x] PROJECT_OVERVIEW, ALGORITHM_ARCHITECTURE, ALGORITHM_EXTENSION_GUIDE 갱신

### Phase 7 — 3단계 화면 단순화와 자동 전략 찾기 속도 개선 ✅ (코드)
명세: [specs/PHASE7_SIMPLIFY_AND_FAST_SEARCH.md](specs/PHASE7_SIMPLIFY_AND_FAST_SEARCH.md)
- [x] 개선 목표 G1~G8 사용자 결정, 명세 작성
- [x] 명세 검토(Fable 5.2 high, 판정 "조건부 타당") 결과 반영
- [x] 0. Phase 1~6 미커밋 코드 기준 커밋 (2026-12-11 사용자 요청으로 커밋)
- [x] 1. 자동 전략 찾기 속도 기준 측정 (Node 단일 스레드 완료. 브라우저 측정은 G6 완료 후 기준 커밋 `a7dc214`과 비교)
- [x] 2. G1 알고리즘 성적표·성적표대로 맞추기·매주 자동 적응 제거 (불러올 때 'adaptive' → 'custom')
- [x] 3. G2 로또의 용지별 전략·자동 용지별 배분 제거 (불러올 때 `App.tsx`에서만 필드 제거, 엔진은 그대로). 연금복권과 공유 파일 정리는 Phase 9
- [x] 4. G3 고정수·제외수·중복 허용을 2단계로 이동
- [x] 5. 개편 후 3단계 구성을 보여 주고 단계 분리 여부 사용자 확인 (한 단계 유지. 6번에서 카드마다 ①②③ 번호와 한 줄 설명을 붙임)
- [x] 6. G4 "풀 크기" → "후보 번호 개수", 3단계 카드 설명 쉬운 문구로 (p720 공유 모달은 선택적 prop만)
- [x] 7. G5 후보 번호 개수를 "확률 최댓값 − 0.5%p 안에서 가장 작은 개수" 표로 모든 사용자에게 자동 적용, 점수 상위 9개 동점 처리 추가, 수동 슬라이더·자동 배치 맞춤 버튼 제거 (사용자 결정, 명세 6절)
- [x] 8. G7 단독 알고리즘 기준선 표시, 표준편차 비례 밴드 안이면 단순한 비율 우선
- [x] 9. G6 자동 전략 찾기 여러 Worker 병렬화 (단일 스레드와 결과 동일, 가지치기 보류) — 코드·Node 측정. 브라우저 시간은 Phase 8 화면 확인(TESTING 3절 3번)
- [x] 10. 검증 4종, TESTING.md 갱신
- 완료 기준: 명세 5절. 핵심은 병렬 결과 = 단일 스레드 결과(순수 함수 테스트), 같은 PC 브라우저에서 K=5·50회·30게임 탐색 시간이 기준 측정의 1/2 이하, 검증 4종 통과.
- G8 원클릭 자동 설정: 사용자 결정(2026-12-12) "지금대로 유지". 휴대폰 30게임 자동 전략 찾기 2분 30초를 보고 정했다. 원클릭은 12개 전략 비교(약 10초) 그대로 둔다.

### Phase 8 — 화면 확인과 미해결 이슈 정리 (완료 2026-12-12)
명세: [specs/PHASE8_UI_CHECK_AND_FIXES.md](specs/PHASE8_UI_CHECK_AND_FIXES.md) (원래 Phase 7, 개편 뒤로 미룸)
- [x] TESTING.md를 개편 후 화면 기준으로 고치고(완료), 사용자가 확인한 결과 전달 — 1~6절은 Claude 자동 확인 통과(2026-12-11, 사용자 위임), 8절 휴대폰 실기기는 사용자가 확인(2026-12-12)
- [x] 화면 확인에서 나온 실패 수정 — 자동 확인 4건(모바일 버튼·용지 카드·안내 문구 폭, 4단계 표기), 휴대폰 확인에서 나온 2건(계획 기준 줄·겹침 경고 제거, 개발 서버 자동 새로고침)
- [x] ~~자동 용지별 배분 customParams 불일치~~ (Phase 7 G2로 기능 제거, 폐기)
- [x] 비교 목록: 실행 중 설정을 바꾸면 결과와 스냅샷이 어긋나는 문제 해소 (실행 시작 때 스냅샷. 화면 확인은 TESTING 2-5)
- 완료 기준: TESTING.md가 모두 통과로 보고되고, 스냅샷 이슈에 테스트가 있으며, 검증 4종이 통과한다. Phase 3~5의 화면 체크박스가 모두 체크된다(제거된 기능 항목은 "제거"로 표시).

### Phase 9 — 연금복권 재분석과 개선 적용 ← 현재
명세: [specs/PHASE9_P720_ANALYSIS_AND_IMPROVEMENTS.md](specs/PHASE9_P720_ANALYSIS_AND_IMPROVEMENTS.md) (연구 R0~R6 완료, 알고리즘·통계 부분은 Fable 중간 effort 검토 2회 반영 완료. 구현 I1~I5는 2026-12-12 사용자 승인). `src/p720/` 수정은 이 단계에서 사용자 승인 아래 한다.
- [x] 연금복권 점수 전략이 무작위보다 나은지 실험 (로또 `scripts/research/`와 같은 방식, 인과 워크포워드) — 결과: 구별되지 않음. `scripts/research/p720_*_report.md`
- [x] 끝자리 분산 등 배치 구조가 당첨 빈도에 주는 효과 측정 — 결과: 현재 생성기의 끝 1·2자리 덮기 부족분이 크다(n=10 끝 1자리 12~20%p). I2 필요
- [x] (I1, 2026-12-12 코드·검증 완료. 화면 확인은 TESTING 6절) 구매 항목별 전략·자동 항목별 배분 제거. 그 뒤 두 앱 공유 파일을 삭제(`StrategyOptimizerModal`, 로또·연금 `strategyOptimizer`, Worker의 용지별 작업, p720 `StrategyDropdown`·`StrategyEditorModal` 등. 로또 쪽 `StrategyDropdown`은 Phase 7에서 삭제했고 `StrategyEditorModal`은 `StrategyAdvancedPanel`로 줄임)
- [x] (I2, 2026-12-12) 끝 1·2자리 덮기: 번호 생성기가 끝자리 사용 횟수를 세어 가장 덜 쓴 끝자리만 후보로 삼고, 제약이 큰 항목을 먼저 만든다. 끝 1·2자리 부족분 0(S1~S4 73개 조합), 고정 숫자가 있을 때도 고정 숫자가 허용하는 최대와 같다(끝 2자리 0.000%p, 끝 1자리 0.08%p)
- [x] (I3, 2026-12-12) 자동 전략 찾기: 6등 이상 당첨 회차 수 순위, 차이가 작으면 단순한 비율, 단독 알고리즘 100% 기준선, 학습·검증 결과 함께 표시
- [x] (I4, 2026-12-12) 병렬 탐색: 후보를 워커 4개(코어−1, 최대 4)에 나눠 계산. 단일 스레드와 결과 동일, 173.7초 → 51.1초(3.4배)
- [x] (I5, 2026-12-12 코드·검증 완료. 화면 확인은 TESTING 6절) 마법사 4단계 합치기(전략·검증 합침), 고정·제외·같은 번호 허용을 2단계로, 쉬운 문구, PRO 버튼은 일반 사용자에게 숨김
- [x] 연금복권 화면 확인 — 2026-12-12 PC Chrome 자동 확인(TESTING 6절 1~7번, 사용자 위임). 휴대폰 실기기 시간 측정은 선택
- 완료 기준: 시작 전에 명세에서 정한다.

### Phase 9B — 로또 시간 감쇠와 고배당 옵션 ← 현재
명세: [specs/PHASE9B_TIME_DECAY_AND_CROWD_AVOID.md](specs/PHASE9B_TIME_DECAY_AND_CROWD_AVOID.md) (사용자 지시 2026-12-12, Fable 검토 반영 완료). 두 옵션의 기본값은 끔.
- [x] 명세 초안 작성, Fable 검토 반영
- [x] 0. 기준 스냅샷 테스트 (`phase9bBaseline.test.ts`)
- [x] A1 시간 감쇠 실험(효과 없음, `scripts/research/p9b_decay_report.md`) → A2 구현(기본 끔, 고급 설정 선택). 화면 확인은 TESTING 9절
- [x] B1 군중도 연구 통과(`scripts/research/p9b_crowd_report.md`)
- [ ] B2 사전 측정과 사용자 결정((가) 동점 깨기만 / (나) 풀 경계 교체) → B3 구현
- 완료 기준: 명세 5절.

### Phase 10 — 운영 배포와 운영 확인
명세: 시작 전에 작성
- [ ] PHP 정규화 실행 확인 (로컬 PHP 설치 또는 운영 서버에서. `crowdAvoid`, `decayHalfLife` 유지 포함)
- [ ] `build:release` → 사용자 승인 → `deploy:ftp`
- [ ] 운영에서 저장 후 새로고침 시 고정수·제외수·배치 설정 유지 확인 (TESTING.md 7절)
- [ ] 다음 주간 동기화 워크플로 실행 결과 확인
- 완료 기준: 운영 URL에서 TESTING.md 7절이 통과하고, 동기화 후 최신 회차가 반영된다.

### 후보 (범위 미정, 결정 전)
- 메인 청크 크기 관리 (현재 약 483kB, 경고 기준 500kB)
- 고배당 옵션과 시간 감쇠는 Phase 9B로 옮김. 유사 과거 구간 비교 화면은 직접 실험에서 무작위와 같아(상위 15개 적중 1.950) 하지 않는다.
- PRO 서버 강제·결제 흐름은 유료화를 하지 않기로 해서(2026-12-12 사용자 결정) 삭제한다.

## 5. 위험

| 위험 | 영향 | 대응 |
|---|---|---|
| 화면 확인을 한 번도 하지 않음 | 마법사·PRO 버튼·p720 모달이 실제로 깨져 있을 수 있음 | Phase 8에서 TESTING.md로 확인 |
| PHP 정규화가 실행 검증되지 않음 | 운영에서 저장 후 고정수·제외수·배치가 사라질 수 있음 | Phase 10에서 운영 확인. 로컬 PHP가 있으면 먼저 확인 |
| 기존 사용자의 번호가 분산 배치로 바뀜 | 이전과 다른 번호가 나와 혼란 | 의도된 변경. 화면 설명 문구 확인 |
| 같은 시드에서도 분산 배치 결과가 Phase 1과 다름 | 저장해 둔 비교 결과가 재현되지 않을 수 있음 | Phase 4 보고서 3.2에 기록됨. 추가 조치 없음 |
| 최적화기 탐색 시간 | 자동 전략 찾기가 30게임에서 Node 단일 스레드 318초(후보 28개, Phase 7 기준 측정). G5 후 기본값(후보 45개, 상위 9개 동점 처리)은 261초. G6 병렬화(Worker 4개) 후 Node 91초 | 브라우저·휴대폰 시간은 Phase 8에서 측정. 휴대폰은 고성능 코어가 적어 이득이 작음 |
| 기존 사용자의 번호가 다시 바뀜 | 용지별 전략(G2)·자동 배치 기준(G5) 변경으로 생성 번호가 달라짐 | 사용자가 승인한 변경. 화면 안내 문구 검토 |
| 자동 전략 찾기 과적합 | 학습 1등이 검증에서 평범해져 기능을 믿기 어려움 | Phase 7 G7(단독 기준선, 단순한 비율 우선) |
| 로또와 연금복권이 잠시 다른 구조 | Phase 9 전까지 공유 파일(용지별 최적화 모달 등)을 연금복권만 씀 | 배포 전 Phase 9에서 정리. 그 전에는 공유 파일의 기존 export를 바꾸지 않음 |
| 기대치 차이 | 사용자 기대("당첨률 향상")와 실제 효과("자주 소액 당첨 배치")가 다름 | 화면 문구 금지어 유지, 목표 절에 명시 |
| PRO 판정이 화면에서만 이뤄짐 | 브라우저 조작으로 PRO 기능 사용 가능 | 현재는 무료로도 같은 설정이 가능해 영향 작음. 유료화 전 서버 강제 필요 |
