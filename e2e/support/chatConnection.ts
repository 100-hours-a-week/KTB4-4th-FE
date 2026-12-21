// 익명대화 WebSocket 연결을 확인하고 끊거나 복구하는 E2E 테스트 도구 모음
import type { BrowserContext, Page } from "@playwright/test";

// 연달아 실행해 서버 연결 제한(1분에 20회)에 걸리면 앱이 5·10·20·30초 간격으로 다시 연결하므로
// 제한이 풀린 뒤의 시도(최대 65초)까지 기다림
const RECONNECT_TIMEOUT_MS = 75_000;

declare global {
  interface Window {
    // 마지막으로 만들어진 익명대화 WebSocket과 STOMP 연결 완료 여부
    __e2eChatConnection?: { socket: WebSocket; isConnected: boolean };
  }
}

// 앱의 연결을 바꾸지 않고 마지막 WebSocket만 기록하며, 페이지를 열기 전에 등록해야 함
export async function recordChatConnection(context: BrowserContext) {
  await context.addInitScript(() => {
    window.WebSocket = new Proxy(window.WebSocket, {
      construct(target, args: ConstructorParameters<typeof WebSocket>) {
        const socket = new target(...args);

        if (socket.url.includes("/anonymous-chats")) {
          const connection = { socket, isConnected: false };

          window.__e2eChatConnection = connection;
          socket.addEventListener("message", ({ data }) => {
            if (typeof data === "string" && data.startsWith("CONNECTED")) {
              connection.isConnected = true;
            }
          });
          socket.addEventListener("close", () => {
            connection.isConnected = false;
          });
        }

        return socket;
      },
    });
  });
}

export async function waitForChatConnection(page: Page) {
  await page.waitForFunction(() => window.__e2eChatConnection?.isConnected === true, undefined, {
    timeout: RECONNECT_TIMEOUT_MS,
  });
}

// 오프라인 전환만으로는 이미 열린 WebSocket이 끊기지 않으므로 직접 닫음
export async function disconnectChat(page: Page) {
  await page.context().setOffline(true);
  await page.evaluate(() => window.__e2eChatConnection?.socket.close());
  await page.waitForFunction(() => window.__e2eChatConnection?.isConnected === false);
}

export async function reconnectChat(page: Page) {
  await page.context().setOffline(false);
  await waitForChatConnection(page);
}
