// 익명대화 WebSocket을 중계하며 서버의 메시지 저장 확인 응답만 버리거나 그 순간 연결을 끊는 E2E 테스트 도구
import type { Page, WebSocketRoute } from "@playwright/test";

const ANONYMOUS_CHAT_SOCKET_URL = /\/ws\/v1\/anonymous-chats/;

type ReplyInterception = "none" | "drop" | "disconnect";

// 서버가 보낸 STOMP MESSAGE 중 내 메시지 저장 확인(ANONYMOUS_CHAT_MESSAGE_SENT)인지 확인함
function isMessageSentReceipt(frame: string | Buffer) {
  const text = typeof frame === "string" ? frame : frame.toString("utf8");

  return text.startsWith("MESSAGE") && text.includes('"ANONYMOUS_CHAT_MESSAGE_SENT"');
}

// 페이지를 열기 전에 등록해야 하며, 따로 지시하지 않으면 모든 프레임을 그대로 전달함
export async function controlChatServerReply(page: Page) {
  let interception: ReplyInterception = "none";
  let isBlocked = false;

  await page.routeWebSocket(ANONYMOUS_CHAT_SOCKET_URL, (socket: WebSocketRoute) => {
    // 끊긴 상태를 유지하는 동안 앱의 재연결 시도는 서버에 연결하지 않고 바로 닫음
    if (isBlocked) {
      void socket.close();
      return;
    }

    const server = socket.connectToServer();

    socket.onMessage((frame) => server.send(frame));
    server.onMessage((frame) => {
      if (interception !== "none" && isMessageSentReceipt(frame)) {
        const current = interception;

        interception = "none";

        if (current === "disconnect") {
          void server.close();
          void socket.close();
        }

        return;
      }

      socket.send(frame);
    });
  });

  return {
    // 서버는 메시지를 저장했지만 앱은 다음 저장 확인 응답 하나를 받지 못함
    dropNextReceipt: () => {
      interception = "drop";
    },
    // 서버가 메시지를 저장한 직후, 앱이 저장 확인을 받기 전에 연결이 끊김
    disconnectBeforeNextReceipt: ({ keepDisconnected = false } = {}) => {
      interception = "disconnect";
      isBlocked = keepDisconnected;
    },
    // 끊긴 상태 유지를 풀어 앱이 다음 재연결 시도에서 서버에 연결되게 함
    allowReconnect: () => {
      isBlocked = false;
    },
  };
}
