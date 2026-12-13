# algo-lotto-picker (LottoPGC)

동행복권 로또 6/45 당첨 이력 분석 · 번호 생성(분산 배치) · 구매 번호 저장·채점·이미지 공유 웹 앱입니다. 같은 저장소에서 연금복권 720+ 앱도 빌드합니다.  
개발 문서는 [doc/PLAN.md](doc/PLAN.md), 사용자 확인 목록은 [doc/TESTING.md](doc/TESTING.md)입니다.  
회원가입/로그인/비밀번호 초기화/탈퇴는 공용 인증 서버(`dothome-auth`)와 연동됩니다.

---

## 주요 명령어

> Windows PowerShell에서 보안 정책 오류가 나면 `npm` 대신 `npm.cmd`를 사용하세요. (동일한 명령어입니다.)

| 명령어 | 설명 |
| --- | --- |
| `npm run dev` | 로컬 개발 서버 실행 (`http://127.0.0.1:5173/lotto/`, 모의 Auth/API 포함) |
| `npm test` | 알고리즘·분석 단위 테스트 실행 (`vitest`) |
| `npm run verify` | PHP 7.0+ 호환성 · SQLite 스키마 · 배포 패키지 검증 |
| `npm run build` | TypeScript 타입 검사 + 프로덕션 정적 빌드 (`dist/`) |
| `npm run build:720pgc` | 연금복권 앱 타입 검사 + 빌드 |
| `npm run build:release` | 닷홈 배포용 `release/lotto/`, `release/720pgc/` 클린 빌드 (프론트 + PHP API + 초기 시드) |
| `npm run deploy:ftp` | `.env` 설정으로 `release/`의 두 앱을 닷홈 FTP(`/html/lotto/`, `/html/720pgc/`)에 업로드 |
| `npm run deploy:ftp -- --dry-run` | 실제 업로드 없이 대상 경로와 파일 목록만 점검 |

---

## FTP 자동 배포 설정 (`.env`)

1. [`.env.example`](.env.example)을 참고해 루트에 `.env` 파일을 작성합니다. (`.env`는 Git에 커밋되지 않습니다.)
   ```dotenv
   FTPURL=your-domain.dothome.co.kr
   FTPID=your_ftp_id
   FTPPW=your_ftp_password
   ```
2. 빌드 후 업로드:
   ```powershell
   npm run build:release
   npm run deploy:ftp
   ```

---

## 닷홈(Dothome) 최초 배포 요약

1. **`dothome-auth` 먼저 배포:** `release/html/auth/` → `/html/auth/`, `release/_app_private/` → `/_app_private/` 업로드 후 `/_app_private/config.php`의 `pepper` 및 메일 설정 변경
2. **로또 앱 배포:** `npm run build:release` 후 `npm run deploy:ftp` 실행 (또는 `release/lotto/` 내용을 서버 `/html/lotto/`에 직접 업로드)
3. **확인:** `https://내도메인/lotto/` 접속 시 `/_app_private/data/lotto.sqlite`가 자동 생성되며 초기 당첨 회차 데이터가 적재됩니다.
