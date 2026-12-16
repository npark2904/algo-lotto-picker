# lottoPGC 개발 계획

마지막 갱신: 2026-12-17

## 현재 단계

**Phase 10 — 운영 배포와 운영 확인 (배포 완료, 휴대폰·Mac 확인 완료)**

개발한 기능은 모두 구현·검증·배포했다(마지막 배포 2026-12-13, 커밋 `e9edf71`). 남은 것은 사람이 하는 일뿐이고 [TESTING.md](TESTING.md) A절 한곳에 모았다.

- 휴대폰·Mac 동작은 사용자가 확인했다(2026-12-14). 남은 확인: PC 공유·요청 팝업(14절), 최신 회차 자동 갱신(12절), 운영 확인 2~4번(7절)
- 사용자 결정 대기: 연금복권 구매 한도 기준, 로또·연금복권 남은 기능 차이, 고배당 옵션 속도 수용 여부 등

**Phase 12 — 번호 뽑기 단계 이동 UX (구현·자동 확인 완료, 배포 전, 휴대폰 실기기 확인 대기)** · [명세](specs/PHASE12_WIZARD_STEP_UX.md)

체크는 사용자가 휴대폰에서 [TESTING 15절](TESTING.md)을 확인한 뒤에 한다.

- [ ] 본문 스와이프로 단계 이동, 상단 단계 카드 줄이 함께 이동
- [ ] 상단 단계 표시가 가려지면 플로팅 현재 단계 버튼
- [ ] 하단 [이전 | 다음] 버튼 자리 통일, 4단계 버튼 줄을 맨 아래로

새 작업을 시작할 때는 이 절을 고치고 단계 명세를 `specs/`에 먼저 쓴다. 새 단계는 4절 표 위에 체크박스 목록으로 적고, 끝나면 표의 한 줄로 줄인다.

---

## 1. 목표

- 로또 6/45 당첨 이력을 분석하고, 사용자가 정한 전략과 구매 계획에 맞춰 번호를 만들어 주는 웹 앱이다. 같은 저장소에서 연금복권 720+ 앱(`src/p720/`)도 빌드한다.
- **핵심 지표: 당첨 회차 수.** 최근 30회차 백테스트에서 5등 이상(3개 이상 일치)이 1게임이라도 나온 회차의 수다.
- **기대치**: 22종 점수 전략은 모두 무작위와 구별되지 않았다. 결과를 바꾸는 것은 번호 배치 구조(분산 배치)뿐이다. 30게임 기준 회차 당첨 확률이 11~14%에서 52~59%로 오른다. "자주 소액 당첨"이 되도록 배치를 바꾸는 효과이고, 당첨 번호를 더 잘 맞히는 것이 아니다. 화면과 문서도 이 범위 안에서만 말한다.
- **제품 원칙**: 결과에 영향을 주는 설정은 모두 무료 사용자가 직접 조작할 수 있다. PRO는 같은 설정을 자동으로 찾아 넣어 줄 뿐이고, 일반 사용자에게는 PRO 버튼이 보이지 않는다. 유료화는 하지 않는다.

## 2. 구조

```
src/
  algorithms/   점수 알고리즘 9종, registry(목록·프리셋·저장 상태 보정),
                spreadArrangement(분산 배치), ticketGenerator(PlanArranger), learningWindow
  analytics/    backtest(인과 워크포워드), roundHitProbability, planRoundEvaluator,
                ratioOptimizer(p720 공유), crowdScore, autoArrangement, autoSetup
  components/   마법사 카드, SavedTab(결과 확인·삭제 모드), ShareImageModal, ProActionButton, 최적화 모달(p720 공유)
  hooks/        useArrangementMetric, useAutoDrawSync
  workers/      최적화기·병렬 비율 탐색 Web Worker
  utils/        purchasePlan, defaults, strategySnapshot, secureRng, drawFreshness, savedTicketEdit, shareCanvas, shareLotto
  p720/         연금복권 앱 (utils/shareP720, savedTickets 포함)
php/lotto/api, php/720pgc/api   운영 API (PHP 7.0 + SQLite): draws, sync, entropy, user-state
server/*.mjs    개발 서버용 Node 미들웨어 (모의 API·모의 인증)
scripts/        verify, build-release, deploy-ftp, sync-p720-draws, research/
.github/workflows/  당첨 번호 동기화 수동 실행(workflow_dispatch)만 남음
```

- 빌드 타깃: `APP_TARGET`으로 고른다. lotto(기본, `/lotto/`)와 720pgc(`/720pgc/`).
- 배포: `npm.cmd run build:release`로 `release/`를 만들고 `npm.cmd run deploy:ftp`로 닷홈에 올린다. 사용자가 요청할 때만 한다.
- 자세한 설명: [PROJECT_OVERVIEW.md](PROJECT_OVERVIEW.md)

## 3. 기술 선택

| 영역 | 선택 | 이유 | 메모 |
|---|---|---|---|
| 프론트엔드 | React 18 + TypeScript(strict) + Vite 6 | 문서화된 근거 없음 | 차트는 SVG 직접, 아이콘 lucide-react |
| 무거운 계산 | Web Worker | 최적화기 탐색이 수십 초~수 분이라 화면이 멈추지 않게 | 로또 자동 전략 찾기는 Worker 최대 4개 병렬(Node 91초, 브라우저 2분) |
| 테스트 | Vitest 2, node 환경 | 문서화된 근거 없음 | `src/__tests__/*.test.ts`만, 컴포넌트 테스트 없음 |
| 운영 서버 | PHP 7.0 + SQLite, 닷홈 FTP 배포 | 호스팅 제약으로 추정 | PHP 7.0 문법만, DB 스키마 변경 금지 |
| 개발 서버 | Vite + Node 22 ESM 미들웨어 | 운영 PHP 없이 API·인증을 흉내 내려고 | `server/authMockService.mjs`가 모의 인증 |
| 인증 | 공용 인증 서버 `dothome-auth` 연동 | 여러 앱이 회원을 공유 | PRO 판정은 화면에서만(서버 강제는 범위 밖) |
| 번호 생성 난수 | `crypto.getRandomValues`와 NIST Beacon XOR | 문서화된 근거 없음 | 테스트·백테스트·분산 배치는 시드 고정 |
| 당첨 번호 동기화 | 앱이 접속할 때 추첨 반영 시각이 지났는데 최신 회차가 없으면 `sync`를 한 번 호출, 실패하면 안내 | GitHub 예약 실행이 17시간 늦게 시작·실패한 적이 있어 없앰 | 로또 토 21:00, 연금복권 목 19:20 이후, 72시간 안에서만 |
| 이미지 공유 | canvas 직접 그리기 | 라이브러리는 번들·Safari 문제로 제외 | Web Share API → 저장·복사 대체 |
| 명령 실행 | `npm.cmd` | PowerShell 실행 정책 | `&&` 대신 명령을 하나씩 |

## 4. 구현된 것 (단계별)

모든 항목의 코드·자동 검증이 끝났다. 단계 명세·보고는 기록용으로 남아 있다. 사용자 확인이 남은 것은 표 아래에 따로 적었다.

| 단계 | 구현된 것 | 명세·기록 |
|---|---|---|
| Phase 1 | 분산 배치 엔진(`spreadArrangement`), 회차 당첨 확률(`roundHitProbability`), 당첨 회차 지표, 서버(PHP·Node) 정규화가 고정수·제외수·배치 설정을 잃던 버그 수정 | [HANDOFF 3절](HANDOFF_PRO_AUTOMATION.md), [보고서](phase_reports/PHASE1_REPORT.md) |
| Phase 2 | 참고 기간 반영, 용지별 가중 평균, 마킹 없으면 불운 역전 제외, 기본 파라미터 통일, 검증 구간 캐시 키 | [HANDOFF 4절](HANDOFF_PRO_AUTOMATION.md), [보고서](phase_reports/PHASE2_REPORT.md) |
| Phase 3 | 마법사 4단계, 번호 배치 카드·검증 카드(당첨 회차, 비교 목록), 다시 섞기 | [HANDOFF 5절](HANDOFF_PRO_AUTOMATION.md), [보고서](phase_reports/PHASE3_REPORT.md) |
| Phase 4 | PRO 자동화(자동 전략 찾기, 원클릭 자동 설정), 최적화기·번호 생성 경로 통일 | [HANDOFF 7절](HANDOFF_PRO_AUTOMATION.md), [보고서](phase_reports/PHASE4_REPORT.md) |
| Phase 5 | 새 알고리즘 `windowRule`·`analogSegment` (성적표·자동 적응은 Phase 7에서 제거) | [HANDOFF 8절](HANDOFF_PRO_AUTOMATION.md), [보고서](phase_reports/PHASE5_REPORT.md) |
| Phase 6 | 기존 문서 갱신 | [보고서](phase_reports/PHASE6_REPORT.md) |
| Phase 7 | 3단계 단순화: 용지별 전략 제거, 고정·제외·중복 허용을 2단계로, 후보 번호 개수 자동(표), 쉬운 문구, 점수 동점 처리, 단독 기준선·단순한 비율 우선, 자동 전략 찾기 병렬화(264초 → 91초) | [명세](specs/PHASE7_SIMPLIFY_AND_FAST_SEARCH.md) |
| Phase 8 | 화면 확인과 수정(자동 브라우저 + 휴대폰 실기기), 비교 목록 스냅샷을 실행 시작 시점으로 고정, 개발 서버 `DEV_NO_HMR` | [명세](specs/PHASE8_UI_CHECK_AND_FIXES.md) |
| Phase 9 | 연금복권: 구매 항목별 전략 제거, 끝 1·2자리 덮기 생성기(부족분 0), 자동 전략 찾기(6등 이상 당첨 회차 순, 단순한 비율 우선, 단독 기준선), 워커 4개 병렬(173.7초 → 51.1초), 마법사 4단계, PRO 버튼 숨김 | [명세](specs/PHASE9_P720_ANALYSIS_AND_IMPROVEMENTS.md) |
| Phase 9B | 로또 선택 기능(기본 끔): 최근 가중 반감기(시간 감쇠), "다른 사람과 덜 겹치는 번호 고르기"(고배당) | [명세](specs/PHASE9B_TIME_DECAY_AND_CROWD_AVOID.md) |
| Phase 10 | 로컬 PHP 7.0.33으로 정규화 확인, iOS·macOS Safari CSS 수정, `build:release` → FTP 배포(2026-12-12, 2026-12-13), 운영 저장·새로고침 유지 확인(사용자) | WORKLOG 보존 기록 |
| Phase 11 | 연금복권 매진 번호 교체(4단계·저장함, 실구매 번호 포함, 전체 통교체, 후보 매진 시 후보만 보충)와 저장함 "AI 비서 요청"(매진 확인·구매 요청을 공유 창으로 전달), 로또 저장함 용지별 "AI 비서 요청"(용지 1장·5,000원 한도). 최종 번호 상위권 버퍼(새로 뽑을 때마다 번호가 달라짐) | [명세](specs/PHASE11_P720_SOLDOUT_REPLACE.md), [TESTING 14절](TESTING.md) |
| 기능 추가 (2026-12-12~13) | 결과 확인 "구매 안한 게임 삭제하기" 삭제 모드(로또·연금복권, 당첨 게임 삭제 불가) · 접속 시 최신 회차 자동 갱신 · 저장 번호 이미지 공유(용지·게임별 색, 당첨 결과 기본 포함) · 연금복권 자주 구매 번호·회차당 한도·저장함 삭제 잠금 | [TESTING 11~13절](TESTING.md) |
| Phase 13 | 교정분리 연쇄 분석(`separatedChain`) 알고리즘 추가(기본 0%·꺼짐, 단독 프리셋 `only-separatedChain`) | [명세](specs/PHASE13_SEPARATED_ARITHMETIC_CHAIN.md) |

사용자 확인이 남은 것(자동 확인은 통과함)
- PC 공유·요청 팝업(14절), 최신 회차 자동 갱신(12절), 운영 확인 2~4번(7절). 휴대폰·Mac 동작은 확인 완료(2026-12-14)

## 5. 위험

| 위험 | 영향 | 대응 |
|---|---|---|
| 기대치 차이 | 사용자 기대("당첨률 향상")와 실제 효과("자주 소액 당첨 배치")가 다름 | 금지어("정확도 향상", "당첨 보장", "회수율 상승") 유지, 1절에 명시 |
| PRO 판정이 화면에서만 이뤄짐 | 브라우저 조작으로 PRO 기능 사용 가능 | 무료로도 같은 설정이 가능해 영향 작음. 유료화는 하지 않기로 함 |
| 자동 전략 찾기 과적합 | 학습 1등이 검증에서 평범해짐 | 단독 기준선 표시, 차이가 작으면 단순한 비율 우선, 순위는 학습 구간만 사용 |
| 자동 전략 찾기 시간 | 30게임에서 PC 2분, 휴대폰 2분 30초 | Worker 병렬화, 진행 표시·중단 버튼, 휴대폰에서 화면 켜 두기 안내 |
| 고배당 옵션이 느림 | 켜면 백테스트 약 2.5배, 생성 약 3.7배(명세 기준 미충족) | 기본 끔. 수용 여부는 사용자 결정 대기 |
| PHP 정규화와 Node 정규화 차이 | 연금복권 오래된 경계 입력 2건이 다름 | 화면이 보내지 않는 값이라 영향 없음. 맞출지는 선택 |
| 당첨 번호 자동 갱신이 동행복권 응답에 의존 | 응답이 늦으면 안내만 뜨고 갱신 안 됨 | 안내 문구, 1분 뒤 재시도, 직접 동기화 버튼 |
| 실기기 전용 문제 | Windows WebKit이 iOS 주소창·홈 화면 앱·공유 시트를 재현 못 함 | TESTING 10·13절로 사용자 확인 |

## 6. 후보 (범위 미정)

- 메인 청크 크기 관리(로또 458 kB, 연금복권 440 kB, 경고 기준 500 kB)
- 유사 과거 구간 비교 화면은 실험에서 무작위와 같아(상위 15개 적중 1.950) 하지 않는다.
- TESTING.md A-2의 사용자 결정 항목 결과에 따라 연금복권에 로또 기능을 더 옮기는 작업
