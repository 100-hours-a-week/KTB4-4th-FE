// 익명대화방에 들어올 때 메시지 목록에 빠진 구간이 없는지 검증
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import AnonymousChatRoomContent from "@/components/anonymousChat/AnonymousChatRoomContent";
import type { AnonymousChatSocketListener } from "@/lib/websocket/anonymousChatSocket";
import { useAnonymousChatPendingMessageStore } from "@/stores/anonymousChatPendingMessageStore";
import { useAnonymousChatStore } from "@/stores/anonymousChatStore";
import { server } from "@/testing/msw/server";

const ROOM_ID = 1;

const mocks = vi.hoisted(() => ({
  router: { replace: vi.fn(), push: vi.fn(), back: vi.fn() },
  toast: { showToast: vi.fn() },
  socketListeners: new Set<AnonymousChatSocketListener>(),
}));

vi.mock("next/navigation", () => ({ notFound: vi.fn(), useRouter: () => mocks.router }));
vi.mock("@/contexts/ToastContext", () => ({ useToastContext: () => mocks.toast }));
vi.mock("@/lib/websocket/anonymousChatSocket", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  addAnonymousChatSocketListener: (listener: AnonymousChatSocketListener) => {
    mocks.socketListeners.add(listener);

    return () => mocks.socketListeners.delete(listener);
  },
}));

function createMessageIds(first: number, last: number) {
  return Array.from({ length: last - first + 1 }, (_, index) => first + index);
}

// messageId가 클수록 늦게 보낸 메시지가 되도록 시각을 정함
function getSentAt(messageId: number) {
  return new Date(Date.UTC(2026, 11, 21, 0, messageId)).toISOString();
}

// 1~lastMessageId번 메시지가 있는 방을 실제 서버처럼 응답함
// 첫 입장 조회는 요청을 받은 시점의 메시지로 응답을 만들고 waitForEntry가 끝난 뒤 전달함
function mockRoomServer(lastMessageId: number, waitForEntry?: Promise<void>) {
  const room = { lastMessageId, entryRequestCount: 0 };
  const profile = { imageUrl: null };

  server.use(
    http.get("*/api/v1/anonymous-chats/:roomId", () =>
      HttpResponse.json({
        message: "익명대화방을 조회했습니다.",
        data: {
          roomId: ROOM_ID,
          targetName: "상대",
          targetProfile: profile,
          partnerStatus: "ACTIVE",
          product: { productId: 1, name: "상품", price: 1000, imageUrl: null },
          askedByMe: true,
          targetUserId: 2,
        },
      }),
    ),
    http.get("*/api/v1/anonymous-chats/:roomId/messages", async ({ request }) => {
      const { searchParams } = new URL(request.url);
      const size = Number(searchParams.get("size"));
      const afterMessageId = searchParams.get("afterMessageId");
      const cursor = searchParams.get("cursor");
      const last = afterMessageId
        ? Math.min(room.lastMessageId, Number(afterMessageId) + size)
        : Number(cursor ?? room.lastMessageId + 1) - 1;
      const first = afterMessageId ? Number(afterMessageId) + 1 : Math.max(1, last - size + 1);
      const messageIds = createMessageIds(first, last);
      const hasNext = afterMessageId ? last < room.lastMessageId : first > 1;

      if (!afterMessageId && !cursor) {
        room.entryRequestCount += 1;
        await waitForEntry;
      }

      return HttpResponse.json({
        message: "익명대화 메시지를 조회했습니다.",
        data: {
          targetName: "상대",
          roomStatus: "ACTIVE",
          endedReason: null,
          endedAt: null,
          items: (afterMessageId ? messageIds : messageIds.reverse()).map((messageId) => ({
            messageId,
            clientMessageId: null,
            sender: "OTHER",
            content: `메시지 ${messageId}`,
            unreadCount: 0,
            sentAt: getSentAt(messageId),
          })),
        },
        nextCursor: hasNext && !afterMessageId ? String(first) : null,
        hasNext,
      });
    }),
  );

  return room;
}

function emitReconnected() {
  mocks.socketListeners.forEach((listener) => listener.onConnected?.({ isReconnect: true }));
}

function createGate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });

  return { opened, open: () => open() };
}

function storeMessages(messageIds: number[]) {
  useAnonymousChatStore.getState().mergeRoomMessages(ROOM_ID, {
    roomStatus: "ACTIVE",
    endedReason: null,
    endedAt: null,
    messages: messageIds.map((messageId) => ({
      messageId,
      content: `메시지 ${messageId}`,
      isMine: false,
      unreadCount: 0,
      sentAt: getSentAt(messageId),
    })),
    nextCursor: null,
    hasNext: false,
  });
}

function receiveMessage(messageId: number) {
  useAnonymousChatStore.getState().applyRealtimeMessage({
    roomId: ROOM_ID,
    messageId,
    content: `메시지 ${messageId}`,
    isMine: false,
    unreadCount: 0,
    sentAt: getSentAt(messageId),
  });
}

function getDisplayedMessageIds() {
  return Array.from(
    document.querySelectorAll<HTMLElement>("[data-counterpart-message-id]"),
    (element) => Number(element.dataset.counterpartMessageId),
  );
}

beforeEach(() => {
  useAnonymousChatStore.getState().reset();
  useAnonymousChatPendingMessageStore.getState().reset();
  // jsdom이 제공하지 않는 화면 노출 감지 기능의 빈 구현
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});

describe("방 재입장", () => {
  it("놓친 메시지가 한 페이지보다 많아도 중간이 빠지지 않은 목록을 표시함", async () => {
    mockRoomServer(50);
    storeMessages(createMessageIds(1, 10));

    render(<AnonymousChatRoomContent chatId={ROOM_ID} />);
    const list = await screen.findByRole("log");

    expect(getDisplayedMessageIds()).toEqual(createMessageIds(31, 50));

    fireEvent.scroll(list);
    await waitFor(() => expect(getDisplayedMessageIds()).toEqual(createMessageIds(11, 50)));
    expect(useAnonymousChatStore.getState().messageIdsByRoomId[ROOM_ID]).toEqual(
      createMessageIds(11, 50),
    );
  });

  it("이전에 끝내지 못한 복구 기준을 지우고 새로 시작함", async () => {
    mockRoomServer(50);
    storeMessages(createMessageIds(1, 10));
    useAnonymousChatStore.getState().startRoomRecovery(ROOM_ID);

    render(<AnonymousChatRoomContent chatId={ROOM_ID} />);
    await screen.findByRole("log");

    expect(getDisplayedMessageIds()).toEqual(createMessageIds(31, 50));
    expect(useAnonymousChatStore.getState().recoveryAfterMessageIdByRoomId).toEqual({});
  });
});

describe("입장 조회를 기다리는 동안", () => {
  it("도착한 새 메시지도 함께 표시함", async () => {
    const gate = createGate();
    const room = mockRoomServer(50, gate.opened);

    render(<AnonymousChatRoomContent chatId={ROOM_ID} />);
    await waitFor(() => expect(room.entryRequestCount).toBe(1));
    receiveMessage(51);
    gate.open();
    await screen.findByRole("log");

    expect(getDisplayedMessageIds()).toEqual(createMessageIds(31, 51));
  });

  it("연결이 끊긴 사이의 메시지를 복구한 뒤 이전 상태의 응답이 와도 빠뜨리지 않음", async () => {
    const gate = createGate();
    const room = mockRoomServer(50, gate.opened);
    storeMessages(createMessageIds(1, 10));

    render(<AnonymousChatRoomContent chatId={ROOM_ID} />);
    await waitFor(() => expect(room.entryRequestCount).toBe(1));
    room.lastMessageId = 100;
    emitReconnected();
    await waitFor(() =>
      expect(useAnonymousChatStore.getState().messageIdsByRoomId[ROOM_ID]).toHaveLength(100),
    );
    gate.open();
    await screen.findByRole("log");

    expect(getDisplayedMessageIds()).toEqual(createMessageIds(31, 100));
  });

  it("이전 상태의 응답이 먼저 와도 끊긴 사이의 메시지를 이어서 복구함", async () => {
    const gate = createGate();
    const room = mockRoomServer(50, gate.opened);
    storeMessages(createMessageIds(1, 10));

    render(<AnonymousChatRoomContent chatId={ROOM_ID} />);
    await waitFor(() => expect(room.entryRequestCount).toBe(1));
    room.lastMessageId = 100;
    gate.open();
    emitReconnected();
    await screen.findByRole("log");

    await waitFor(() => {
      const messageIds = getDisplayedMessageIds();

      expect(messageIds).toEqual(createMessageIds(messageIds[0], 100));
    });
  });
});

describe("전송 대기 메시지 표시", () => {
  function addPendingMessage(clientMessageId: string, content: string) {
    useAnonymousChatPendingMessageStore.getState().addPendingMessage({
      roomId: ROOM_ID,
      clientMessageId,
      content,
      sentAt: getSentAt(10),
      lastAttemptAt: getSentAt(10),
    });
  }

  function getMyMessage(content: string) {
    return screen
      .getAllByRole("article", { name: /^내 메시지/ })
      .find((article) => article.textContent?.includes(content));
  }

  it("연결을 기다리는 메시지는 연결되면 전송으로, 보내는 중인 메시지는 전송 중으로 표시함", async () => {
    mockRoomServer(3);
    addPendingMessage("queued", "대기 메시지");
    addPendingMessage("sending", "전송 메시지");
    useAnonymousChatPendingMessageStore.getState().markPendingMessageQueued("queued");

    render(<AnonymousChatRoomContent chatId={ROOM_ID} />);
    await screen.findByRole("log");

    expect(getMyMessage("대기 메시지")?.textContent).toContain("연결되면 전송");
    expect(getMyMessage("대기 메시지")?.textContent).not.toContain("전송 중");
    expect(getMyMessage("전송 메시지")?.textContent).toContain("전송 중");
  });
});

describe("놓친 메시지 복구 실패 안내", () => {
  it("토스트 대신 입력창 위에 안내하고 다시 불러오면 빠진 메시지를 표시함", async () => {
    const room = mockRoomServer(3);
    let failRecovery = true;

    server.use(
      http.get("*/api/v1/anonymous-chats/:roomId/messages", ({ request }) => {
        const isRecovery = new URL(request.url).searchParams.has("afterMessageId");

        if (isRecovery && failRecovery) {
          return HttpResponse.json({ message: "잘못된 요청입니다.", data: null }, { status: 400 });
        }

        return undefined;
      }),
    );

    render(<AnonymousChatRoomContent chatId={ROOM_ID} />);
    await screen.findByRole("log");

    room.lastMessageId = 5;
    emitReconnected();
    await screen.findByText("누락된 메시지를 불러오지 못했어요.");
    expect(mocks.toast.showToast).not.toHaveBeenCalled();

    failRecovery = false;
    fireEvent.click(screen.getByRole("button", { name: "다시 불러오기" }));

    await waitFor(() => expect(getDisplayedMessageIds()).toEqual(createMessageIds(1, 5)));
    expect(screen.queryByText("누락된 메시지를 불러오지 못했어요.")).toBeNull();
  });
});
