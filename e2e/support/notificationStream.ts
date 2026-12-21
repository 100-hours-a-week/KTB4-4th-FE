// 익명대화와 관계없는 실시간 알림 연결을 테스트 브라우저에서 대신 응답하는 도구
import type { BrowserContext } from "@playwright/test";

// 화면을 짧은 시간에 여러 번 열면 알림 연결이 서버 요청 제한에 걸리고, 앱은 토큰을 갱신함
// 갱신 도중 테스트가 끝나면 무효가 된 토큰이 저장돼 다음 테스트가 로그인 화면으로 이동하므로 미리 막음
export async function stubNotificationStream(context: BrowserContext) {
  await context.route("**/api/v1/notifications/stream", (route) =>
    route.fulfill({
      contentType: "text/event-stream",
      // 응답이 끝난 뒤 브라우저가 테스트 중에 다시 연결하지 않도록 재연결 간격을 1시간으로 둠
      body: "retry: 3600000\n\n",
    }),
  );
}
