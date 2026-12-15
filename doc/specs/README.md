# 세부 명세

단계를 시작하기 전에 그 단계의 명세를 이 폴더에 작성한다. 구현자가 명세와 여기서 가리키는 코드만 보고 작업할 수 있어야 한다.

## 파일 목록

| 단계 | 명세 |
|---|---|
| Phase 1~6 | [../HANDOFF_PRO_AUTOMATION.md](../HANDOFF_PRO_AUTOMATION.md) (3·4·5·7·8·9절). 이 폴더를 만들기 전에 작성된 명세라 옮기지 않고 그대로 둔다. |
| Phase 7 | [PHASE7_SIMPLIFY_AND_FAST_SEARCH.md](PHASE7_SIMPLIFY_AND_FAST_SEARCH.md) |
| Phase 8 | [PHASE8_UI_CHECK_AND_FIXES.md](PHASE8_UI_CHECK_AND_FIXES.md) |
| Phase 9 | [PHASE9_P720_ANALYSIS_AND_IMPROVEMENTS.md](PHASE9_P720_ANALYSIS_AND_IMPROVEMENTS.md) |
| Phase 9B | [PHASE9B_TIME_DECAY_AND_CROWD_AVOID.md](PHASE9B_TIME_DECAY_AND_CROWD_AVOID.md) |
| Phase 11 | [PHASE11_P720_SOLDOUT_REPLACE.md](PHASE11_P720_SOLDOUT_REPLACE.md) |
| Phase 12 | [PHASE12_WIZARD_STEP_UX.md](PHASE12_WIZARD_STEP_UX.md) |

## 파일 이름

`PHASE<번호>_<영문_요약>.md`. 예: `PHASE8_PRODUCTION_DEPLOY.md`

## 형식

```markdown
# Phase N — 제목

작성일 YYYY-MM-DD · 상태: 초안 | 진행 중 | 완료

## 1. 목표
이 단계가 끝나면 무엇이 달라지는지 2~4줄.

## 2. 범위
- 하는 것
- 하지 않는 것

## 3. 현재 상태
관련 코드 위치(파일과 함수 이름), 지금 동작, 문제.

## 4. 할 일
번호를 붙여 순서대로. 각 항목에 바꿀 파일, 바꿀 내용, 추가할 테스트를 적는다.

## 5. 완료 기준
확인할 수 있는 문장으로. 자동 테스트로 확인할 것과 화면에서 확인할 것을 나눈다.

## 6. 명세와 다르게 한 것
구현 중에 채운다. 무엇을 왜 다르게 했는지.
```

## 규칙

- 줄 번호 대신 파일과 함수 이름으로 위치를 적는다.
- 완료 기준의 수치는 구현 중에 임의로 낮추지 않는다. 맞출 수 없으면 멈추고 보고한다.
- 단계가 끝나면 상태를 "완료"로 바꾸고 6절을 채운다.
