// 실제 BE와 WebSocket에 연결해 익명대화를 확인하는 Playwright E2E 테스트 설정
import { defineConfig, devices } from "@playwright/test";

const APP_URL = "https://localhost:3000";

export default defineConfig({
  testDir: "./e2e",
  // 모든 시나리오가 같은 대화방을 쓰므로 메시지가 섞이지 않도록 하나씩 실행함
  fullyParallel: false,
  workers: 1,
  // 앱이 스스로 다시 연결할 때까지 기다리는 시나리오가 있어 기본값(30초)보다 길게 둠
  timeout: 120_000,
  reporter: "list",
  use: {
    baseURL: APP_URL,
    // Caddy가 로컬 인증 기관으로 발급한 인증서를 허용함
    ignoreHTTPSErrors: true,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    launchOptions: {
      // 테스트 방문이 실제 방문자 통계에 섞이지 않도록 Google Analytics 스크립트를 불러오지 않음
      args: ["--host-resolver-rules=MAP www.googletagmanager.com ~NOTFOUND"],
    },
  },
  projects: [
    {
      name: "login",
      testMatch: "auth.setup.ts",
      // 실패 기록에 비밀번호가 남지 않도록 화면과 요청을 저장하지 않음
      use: {
        ...devices["Desktop Chrome"],
        channel: "chrome",
        screenshot: "off",
        trace: "off",
      },
    },
    {
      name: "chrome",
      dependencies: ["login"],
      use: { ...devices["Desktop Chrome"], channel: "chrome" },
    },
  ],
  // 위에서부터 순서대로 확인하며, 이미 켜진 서버는 그대로 쓰고 종료하지 않음
  webServer: [
    {
      // BE는 직접 켜 두어야 하므로, 꺼져 있으면 빌드 전에 안내하고 중단함
      command: "echo 'BE(8080)가 꺼져 있습니다. BE를 먼저 켠 뒤 다시 실행해 주세요.' >&2; exit 1",
      url: "http://localhost:8080/actuator/health",
      reuseExistingServer: true,
    },
    {
      command: "npm run build && npm run start -- -p 3001",
      url: "http://localhost:3001/login",
      reuseExistingServer: true,
      timeout: 5 * 60 * 1_000,
      env: {
        // 페이지와 같은 https 주소로 연결해 로그인 쿠키가 WebSocket에도 전달되도록 함
        NEXT_PUBLIC_ANONYMOUS_CHAT_WS_URL: "wss://localhost:3000/ws/v1/anonymous-chats",
        NEXT_PUBLIC_USE_MOCK_DATA: "false",
        // 테스트용 빌드의 소스맵과 오류가 Sentry로 전송되지 않도록 함
        NEXT_PUBLIC_SENTRY_DSN: "",
        SENTRY_DSN: "",
        SENTRY_AUTH_TOKEN: "",
      },
    },
    {
      // 테스트 결과가 묻히지 않도록 안내 로그는 빼고 경고와 오류만 출력함
      command: `caddy run --config scripts/perf/Caddyfile 2>&1 | grep -v '"level":"info"' >&2`,
      url: `${APP_URL}/login`,
      ignoreHTTPSErrors: true,
      reuseExistingServer: true,
      env: {
        // 직접 켠 Caddy가 종료 대기 중이어도 관리용 포트(2019)가 겹치지 않도록 함
        CADDY_ADMIN: "localhost:2020",
      },
    },
  ],
});
