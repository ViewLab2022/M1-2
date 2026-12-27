# M1-2: K-뷰티 트렌드 대시보드

React 프론트엔드와 FastAPI 백엔드로 구성된 대시보드와 AI 채팅 서비스입니다.

## 구조

- `frontend/`: Vite + React. 화면 코드는 대부분 `src/App.jsx`에 있습니다.
- `main.py`, `app/`: FastAPI. 요청 흐름은 `app/routers` → `app/services` → `app/repositories`(Firestore)입니다.
- `apps-script/`: 구글 알리미 메일의 기사 목록을 Firestore에 저장하는 Google Apps Script. 저장소와 자동 연동되지 않으므로, 고치면 script.google.com에도 붙여 넣어야 합니다.
- `app/api/endpoints/`와 `news-trend-timescale/`은 `main.py`에서 사용하지 않습니다.
- `README.md`의 API 명세와 프로젝트 구조는 현재 코드와 다릅니다. 실제 경로는 `app/routers`를 기준으로 확인합니다.

## 배포

| 대상 | 위치 | 설정 파일 |
|---|---|---|
| 프론트엔드 | Vercel (https://m1-2-two.vercel.app) | `vercel.json` |
| 백엔드 | Render (https://my-backend-service-kroe.onrender.com) | `render.yaml`, `Dockerfile` |

- `main`에 병합하면 Vercel 운영 배포가 시작됩니다.
- 백엔드 수정은 Render에 새 커밋이 배포되어야 적용됩니다. 병합 후 반영되었는지 확인합니다.

## 환경 변수

값은 저장소에 커밋하지 않습니다.

- Vercel: `VITE_API_BASE_URL`(Render 주소). 빌드할 때 포함되므로 변경 후 재배포해야 합니다. 공개되는 값이므로 `VITE_` 변수에 비밀값을 넣지 않습니다.
- Render: `FIRESTORE_CREDENTIALS_JSON`, `FIRESTORE_PROJECT_ID`, `GEMINI_API_KEY`, `CORS_ORIGINS`(Vercel 주소), `GEMINI_MODEL`(선택, 기본값은 `app/core/config.py`)

## 확인 명령

```bash
npm ci --prefix frontend
npm run lint --prefix frontend
npm run build --prefix frontend
uvicorn main:app --port 8000
```

자동 테스트는 없습니다. Firestore 인증 정보가 없어도 서버는 실행되며, 데이터 API는 503을 반환합니다.

## 문제 해결

- 화면에 "Failed to fetch": 백엔드 실행 여부(`/health`)와 `CORS_ORIGINS`를 확인합니다.
- HTTP 503: Firestore 인증 정보가 없거나 잘못되었습니다.
- HTTP 404 "데이터가 없습니다": 해당 사용자의 데이터가 없습니다. Apps Script 실행 결과를 확인합니다. 기본 사용자 ID는 `user_123`입니다.
- 채팅 실패: Gemini 오류도 HTTP 200과 안내 문구로 반환되므로 Render 로그에서 원인을 확인합니다. 모델이 종료되었는지도 확인합니다.
- 브라우저에 저장된 백엔드 주소가 `VITE_API_BASE_URL`보다 우선합니다.

## 주의 사항

- 샘플 생성 기능(`seed_kbeauty_data`)은 50~100 사이의 임의 값 105개를 만듭니다. 이 데이터를 실제 K-뷰티 트렌드로 제시하거나 인용하지 않습니다.
- 대시보드는 `k_beauty_google_alert`만 표시하고 샘플 값(`k_beauty_trend_index`)은 표시하지 않습니다. 하루 한 문서이며 `articles`에 제목·매체명·링크가 들어 있습니다.
- 구글 알리미는 하루 약 10건만 골라 보냅니다. 기사 수를 관심도 지표로 쓰거나, 주제별 비중을 전체 언론 보도의 비중으로 해석하지 않습니다.
- 주제 분류 낱말은 `frontend/src/alerts.js`에 있습니다.
