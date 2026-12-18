# 로컬 프로덕션 빌드 성능 측정 환경

로컬 프로덕션 빌드(`next start`)를 배포 환경과 비슷한 조건에서 측정하기 위한 Caddy 리버스 프록시 설정입니다. 배포 환경의 ALB와 같이 `/api/v1/*` 요청과 익명대화 WebSocket(`/ws/*`) 연결은 백엔드로, 나머지 요청은 Next.js 서버로 전달하고, 브라우저와는 HTTPS·HTTP/2로 통신합니다.

로컬 `next start`에는 개발 서버의 `/api/v1` rewrite가 적용되지 않아 브라우저의 API 요청이 404가 됩니다. 이 설정은 프로젝트 코드와 배포 이미지를 바꾸지 않고 이 문제를 해결합니다.

> **필수:** `next start`로 실행한 빌드를 측정하거나 재현할 때는 반드시 Caddy를 실행하고 `https://localhost:3000`으로 접속합니다. `http://localhost:3001`에 바로 접속한 결과는 API 요청이 실패하므로 사용하지 않습니다.

| 확인 환경                                                   | Caddy  | 접속 주소                |
| ----------------------------------------------------------- | ------ | ------------------------ |
| `next start` (`build:perf`, `build:perf:profile`) 측정·재현 | 필수   | `https://localhost:3000` |
| `npm run dev` 로그인·화면 확인 (`/api/v1` rewrite가 적용됨) | 불필요 | `http://localhost:3000`  |

측정 전에 다음 명령으로 실행 상태를 확인합니다. `3000` 포트에 `caddy`, `3001` 포트에 `node`, `8080` 포트에 백엔드가 표시되어야 합니다. `https://localhost:3000`이 502를 반환하면 Caddy는 실행 중이지만 `next start`가 꺼져 있는 상태입니다.

```bash
lsof -nP -iTCP:3000 -iTCP:3001 -iTCP:8080 -sTCP:LISTEN
```

## 구성

| 주소                     | 역할                                                                                        |
| ------------------------ | ------------------------------------------------------------------------------------------- |
| `https://localhost:3000` | Caddy. 브라우저가 접속하는 측정 주소 (HTTP/2, Caddy 로컬 인증서)                            |
| `http://localhost:3001`  | `next start`. Caddy가 `/api/v1/*`·`/ws/*`를 제외한 요청을 전달함                            |
| `http://localhost:8080`  | 로컬 백엔드. Caddy가 `/api/v1/*` 요청(SSE 응답 즉시 전달)과 `/ws/*` WebSocket 연결을 전달함 |
| `http://localhost:3000`  | `npm run dev`. 로그인할 때만 Caddy 대신 잠시 실행함                                         |

Caddy는 `next.config.ts`가 붙이는 `Strict-Transport-Security` 헤더를 응답에서 제거합니다. 이 헤더가 브라우저에 저장되면 로그인용 `http://localhost:3000` 개발 서버에 접속할 수 없기 때문입니다.

## 준비

처음 한 번만 진행합니다.

```bash
brew install caddy
```

Caddy를 처음 실행하면 로컬 인증 기관이 만들어지고 macOS 키체인에 신뢰 등록을 요청합니다. 비밀번호 입력 창이 뜨면 입력합니다. 자동 등록이 되지 않았다면 Caddy를 실행한 상태에서 다른 터미널에서 `caddy trust`를 실행합니다. Chrome이 켜져 있었다면 완전히 종료한 뒤 다시 엽니다.

## 실행 순서

로그인은 백엔드가 로그인 후 `http://localhost:3000`으로 돌아오므로 개발 서버에서 진행하고, 로그인 쿠키를 그대로 사용해 측정 환경으로 넘어갑니다. 쿠키는 포트와 http·https를 구분하지 않고 `localhost` 단위로 저장됩니다.

1. 로컬 백엔드를 `8080` 포트로 실행합니다.
2. 측정할 코드로 프로덕션 빌드를 만듭니다. 측정할 지표에 맞는 빌드는 [측정 빌드](#측정-빌드)를 참고합니다.

   ```bash
   npm run build:perf
   ```

3. 개발 서버로 로그인합니다. `npm run dev` 실행 후 `http://localhost:3000`에서 로그인하고, 로그인이 끝나면 개발 서버를 종료합니다(`Ctrl+C`).
4. 다른 터미널에서 프로덕션 서버를 실행합니다.

   ```bash
   npm run start -- -p 3001
   ```

5. 다른 터미널에서 Caddy를 실행합니다. 측정·재현에 필수이며, `address already in use` 오류가 나면 이미 실행 중인 Caddy가 있는 것이므로 그대로 사용하거나 해당 터미널에서 종료한 뒤 다시 실행합니다.

   ```bash
   caddy run --config scripts/perf/Caddyfile --adapter caddyfile
   ```

6. Chrome에서 `https://localhost:3000`에 접속해 측정합니다. DevTools Network 탭의 Protocol 열이 `h2`인지 확인합니다.

종료할 때는 Caddy와 `next start` 터미널에서 각각 `Ctrl+C`를 누릅니다.

## 다시 로그인하기

리프레시 토큰이 만료되면 측정 환경에서 `/login`으로 이동합니다. 측정 환경에서는 로그인할 수 없으므로 다음 순서로 다시 로그인합니다.

1. Caddy만 종료합니다(`Ctrl+C`). `next start`는 그대로 둡니다.
2. `npm run dev` 실행 후 `http://localhost:3000`에서 로그인하고, 개발 서버를 종료합니다.
3. Caddy를 다시 실행합니다.

## 측정 빌드

`NEXT_PUBLIC_*` 값은 빌드할 때 코드에 들어가므로 측정용 설정은 빌드 명령에서 지정합니다. 두 빌드 모두 목업 데이터(`NEXT_PUBLIC_USE_MOCK_DATA`)와 계측 코드(`NEXT_PUBLIC_PERF_INSTRUMENT`)를 켭니다.

| 명령                         | 측정 지표                                                      | 비고                                                                         |
| ---------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `npm run build:perf`         | 로딩·구간 지표 (Web Vitals, Long Task, 이미지, 목록 표시 시간) | 일반 프로덕션 빌드                                                           |
| `npm run build:perf:profile` | 렌더링 지표 (`render:*`)                                       | React 프로파일링 빌드. 실행이 조금 느려지므로 로딩·구간 지표는 측정하지 않음 |

두 빌드는 같은 `.next` 폴더에 저장되므로 측정할 지표를 바꿀 때마다 다시 빌드하고 `next start`를 다시 실행합니다. 일반 `npm run build`와 배포 이미지에는 계측 코드가 꺼진 상태로 빌드됩니다.

## 익명대화 WebSocket 확인

익명대화 WebSocket을 확인할 때는 WebSocket 주소를 측정 주소(`wss://localhost:3000`)로 바꿔 빌드합니다.

`.env.local`의 WebSocket 주소(`ws://localhost:8080/ws/v1/anonymous-chats`)를 그대로 빌드하면 `https://localhost:3000` 페이지에서 연결할 때 로그인 쿠키가 전달되지 않습니다. 로그인 쿠키는 `SameSite=Lax`이고 Chrome은 `https`와 `ws`(`http`)처럼 프로토콜이 다르면 다른 사이트로 보기 때문입니다. 백엔드는 쿠키 없는 연결을 `401`로 거절하고, 브라우저 콘솔에는 상태 코드 없이 `WebSocket connection ... failed`만 표시됩니다.

WebSocket 주소를 바꾸면 페이지와 같은 주소로 연결되어 쿠키가 전달되고, Caddy가 `/ws/*` 연결을 백엔드로 전달합니다. `NEXT_PUBLIC_*` 값은 빌드할 때 코드에 들어가므로 빌드 명령에서 지정하며, 명령에 지정한 값이 `.env.local`보다 우선합니다.

```bash
NEXT_PUBLIC_ANONYMOUS_CHAT_WS_URL=wss://localhost:3000/ws/v1/anonymous-chats npm run build
```

측정 빌드에서 WebSocket도 확인하려면 같은 값을 `npm run build:perf` 앞에 붙입니다. 빌드 후 다음 명령이 파일 경로를 출력하면 바뀐 주소가 들어간 것입니다.

```bash
grep -rl "wss://localhost:3000/ws/v1/anonymous-chats" .next/static
```

DevTools Network 탭의 `소켓` 필터에서 요청 URL이 `wss://localhost:3000/ws/v1/anonymous-chats`이고 상태 코드가 `101`이면 연결된 것입니다.

## 계측 결과 확인

측정 빌드에서는 브라우저 콘솔의 `window.__perf`로 결과를 확인합니다.

| 명령               | 동작                                                               |
| ------------------ | ------------------------------------------------------------------ |
| `__perf.summary()` | 지표별 회차 수(`count`)·합계(`total`)·중앙값·최솟값·최댓값 표 출력 |
| `__perf.entries()` | 회차별 원본 기록과 상세 정보 반환                                  |
| `__perf.reset()`   | 기록 초기화. 시나리오를 바꿀 때 사용                               |

기록은 페이지 메모리에만 보관되므로 새로고침하면 사라집니다. 새로고침이 필요한 지표는 회차마다 값을 따로 기록합니다.

### 지표

| 지표                                | 내용                                                                 | 시간 단위 |
| ----------------------------------- | -------------------------------------------------------------------- | --------- |
| `product-list:page-load`            | 문서 로드 시작부터 상품 목록 첫 페이지가 DOM에 반영될 때까지         | ms        |
| `product-list:filter-change`        | 카테고리·예산 변경부터 바뀐 조건의 첫 페이지가 DOM에 반영될 때까지   | ms        |
| `web-vitals:LCP`·`FCP`·`TTFB`·`INP` | 가장 큰 콘텐츠 표시·첫 콘텐츠 표시·첫 응답·상호작용 반응 시간        | ms        |
| `web-vitals:CLS`                    | 화면 밀림 점수                                                       | 점수      |
| `longtask`                          | 50ms 이상 메인 스레드를 점유한 작업 (`count`는 횟수, `total`은 합계) | ms        |
| `image:transfer-bytes`              | 이미지 요청별 전송량 (`count`는 요청 수, `total`은 전송량 합계)      | byte      |
| `render:{영역}:{mount\|update}`     | 영역 렌더링 시간 (`count`는 렌더링 횟수). profile 빌드에서만 기록    | ms        |

`render:*`의 영역은 `personal-recommendations-list`(내 추천 목록), `gift-recommendations-list`(공개 상품 목록), `product-card`(상품 카드 각각)입니다. `mount`는 새로 그려진 경우, `update`는 이미 있던 화면을 다시 그린 경우입니다.

### 측정할 때 주의할 점

- `product-list:page-load`와 Web Vitals는 주소창 입력이나 새로고침으로 페이지를 처음 불러온 경우에만 기록됩니다. 다른 화면에서 링크로 들어온 경우는 기록되지 않습니다.
- CLS와 INP는 탭을 숨기거나 페이지를 떠날 때 확정됩니다. `__perf.summary()` 전에 다른 탭으로 전환했다가 돌아옵니다.
- 브라우저 캐시를 확인만 하고 다시 받지 않은 이미지는 전송량이 약 300byte(응답 헤더 크기)로 기록됩니다. 첫 로드 측정은 회차마다 새로고침 버튼을 우클릭해 "캐시 비우기 및 강력 새로고침"으로 진행합니다.
- 같은 카테고리나 같은 예산을 다시 적용하면 목록이 바뀌지 않으므로 `product-list:filter-change`를 기록하지 않습니다.
- 측정 조건(네트워크 제한, CPU 제한, 창 크기, 확장 프로그램)은 기준선과 개선 후 측정에서 같게 유지합니다.

## 측정 규칙

토큰 재발급이나 재로그인이 섞이면 요청 수와 대기 시간이 늘어나 측정값이 달라집니다.

- 측정을 시작하기 직전에 새로 로그인합니다.
- 측정 중 Network 탭에 `401` 응답, `/api/v1/auth/csrf`, `/api/v1/auth/refresh` 요청이 보이면 그 회차는 무효로 하고 같은 시나리오를 처음부터 다시 측정합니다.
- `/login`으로 이동했다면 측정을 멈추고 [다시 로그인하기](#다시-로그인하기) 후 해당 시나리오를 처음부터 다시 측정합니다.
- 무효로 한 회차와 이유(토큰 재발급, 재로그인)를 측정 기록에 남깁니다.

## 배포 환경과의 차이

| 항목      | 배포 환경            | 측정 환경                                       |
| --------- | -------------------- | ----------------------------------------------- |
| 경로 분기 | ALB Listener Rule    | Caddy `handle /api/v1/*`                        |
| 인증서    | 공인 인증서          | Caddy 로컬 인증 기관 인증서                     |
| HSTS 헤더 | 적용됨               | 제거됨                                          |
| 네트워크  | 실제 네트워크        | 로컬 연결. 필요하면 DevTools 네트워크 제한 사용 |
| 로그인    | 서비스 주소에서 직접 | 개발 서버에서 로그인한 뒤 쿠키를 이어서 사용    |

## 정리

측정 작업을 모두 마친 뒤 키체인에서 Caddy 인증 기관 신뢰를 해제합니다.

```bash
caddy untrust
```
