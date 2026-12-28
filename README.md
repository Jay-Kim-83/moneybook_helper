# 우리집 살림 (Moneybook)

은행·카드·고정 지출을 관리하고 월별 결제 내역을 전월과 비교하는 가계부 웹 애플리케이션입니다.
Node.js 내장 모듈과 `pg`(Postgres 사용 시)로 동작하며, 비밀번호 로그인으로 보호됩니다.

## 실행 방법 (로컬)

```bash
node server.js
```

브라우저에서 `http://localhost:3000` 접속 → 로그인.
로컬 개발 시 `ADMIN_PASSWORD`를 설정하지 않으면 기본 비밀번호 `moneybook`이 사용됩니다.

## 주요 기능

- **은행 관리** — 은행명·별칭·계좌 끝 4자리 등록/수정/삭제
- **카드 관리** — 카드사·별칭·카드 끝 4자리·연결 은행 등록/수정/삭제
- **고정 지출** — 카드 외 정기 지출 등록/수정/삭제
- **은행별 카드 보기** — 은행 섹션별 연결된 카드 표시
- **이번달 결제** — 은행 잔액 입력, 카드 결제 전월 대비 비교, 고정 지출 자동 등록, 실시간 요약
- **이력** — 월별 결제 기록을 따로 저장(`data/monthly/YYYY-MM.json`)하고 요약과 함께 조회·재열람·삭제
- **우리집 미용실** — 별도 사이트로 연결되는 링크
- **주소록** — 이름·연락처·주소 관리, 검색, 엑셀 내보내기
- **시스템** — git 커밋 & 푸시(Render 자동 배포 트리거), 앱 재시작, 상태 표시

## 보안 설계

민감 금융정보는 **저장하지 않는** 것을 원칙으로 합니다.

- ❌ CVC, 전체 카드번호, 전체 계좌번호, 비밀번호 힌트는 수집하지 않습니다.
- ✅ 카드·계좌는 **끝 4자리**와 별칭으로만 식별합니다. (서버에서 숫자 4자리로 강제 정규화)
- 🔐 모든 페이지·API는 **비밀번호 로그인**으로 보호됩니다. (HMAC 서명 세션 쿠키, HttpOnly)
- 🔒 운영 환경에서는 `Secure` 쿠키가 적용되며 Render가 HTTPS를 제공합니다.

## 환경 변수

| 변수 | 설명 |
|---|---|
| `ADMIN_PASSWORD` | 로그인 비밀번호 (운영 환경 필수) |
| `DATABASE_URL` | Postgres 접속 주소. 설정하면 파일 대신 Postgres(Neon 등)에 저장 (운영 환경 필수) |
| `INGEST_KEY` | 문자 수집(`/api/ingest`) 인증 키 |
| `DATA_KEY` | 보안 정보 암호화 키. 바뀌면 저장된 보안 정보를 복호화할 수 없음 |
| `SESSION_SECRET` | 세션 서명 키. 미설정 시 저장소에 자동 생성·보관되어 재시작해도 로그인이 유지됨 |
| `NODE_ENV` | `production`이면 Secure 쿠키 적용 |
| `DATA_DIR` | 파일 저장 디렉터리 (`DATABASE_URL`이 없을 때만 사용, 기본 `./data`) |
| `PORT` | 서버 포트 (기본 3000) |

## Render.com 배포

1. GitHub 저장소를 Render에 연결하고 `render.yaml`로 배포(Blueprint)합니다. **무료 플랜**으로 동작합니다.
2. `ADMIN_PASSWORD`·`DATABASE_URL`·`INGEST_KEY`·`DATA_KEY`는 Render 대시보드에서 직접 입력합니다. (`SESSION_SECRET`은 자동 생성)
3. 무료 플랜은 디스크가 휘발성이므로 데이터는 `DATABASE_URL`의 Postgres(Neon 무료 플랜)에 영구 보존합니다.
   - 무료 플랜은 15분간 요청이 없으면 잠들므로, 문자 수집 지연을 막으려면 외부 핑으로 상시 가동합니다.

## 기술 스택

- 백엔드: Node.js (내장 `http`·`crypto`) + `pg`
- 프론트엔드: Tailwind CSS, SweetAlert2, Chart.js (CDN), SheetJS (엑셀 내보내기 시에만 로드)
- 저장소: Postgres(`DATABASE_URL` 설정 시) 또는 JSON 파일(`DATA_DIR`)
