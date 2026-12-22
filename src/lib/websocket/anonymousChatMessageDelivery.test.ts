// 연결이 끊긴 동안 보내지 못한 익명대화 메시지의 대기·자동 재전송, 응답이 없는 메시지의 저장 확인과
// 대화방 종료·퇴장 시 정리 검증
import { render } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import AnonymousChatSocketInitializer from "@/components/layout/AnonymousChatSocketInitializer";
import type * as AnonymousChatRoomApiModule from "@/lib/api/anonymousChatRoom";
import type { AnonymousChatMessage, AnonymousChatRoomMessages } from "@/lib/api/anonymousChatRoom";
import {
  type AnonymousChatEvent,
  addAnonymousChatEventHandler,
} from "@/lib/websocket/anonymousChatEvents";
import {
  confirmAnonymousChatMessage,
  completeAnonymousChatRoomRecovery,
  discardAnonymousChatRoomMessages,
  registerAnonymousChatRoomRecovery,
  retryAnonymousChatMessage,
  sendAnonymousChatMessage,
} from "@/lib/websocket/anonymousChatMessageDelivery";
import type * as AnonymousChatSocketModule from "@/lib/websocket/anonymousChatSocket";
import type {
  AnonymousChatMessagePublishRequest,
  AnonymousChatSocketListener,
} from "@/lib/websocket/anonymousChatSocket";
import { useAnonymousChatPendingMessageStore } from "@/stores/anonymousChatPendingMessageStore";
import { useAnonymousChatStore } from "@/stores/anonymousChatStore";

const ROOM_ID = 1;
const OTHER_ROOM_ID = 2;
const RESPONSE_TIMEOUT_MS = 10_000;
const QUEUE_LIMIT_MS = 5 * 60_000;

const mocks = vi.hoisted(() => ({
  isConnected: true,
  published: [] as AnonymousChatMessagePublishRequest[],
  socketListeners: new Set<AnonymousChatSocketListener>(),
  // 서버에 저장된 내 메시지 목록과, 응답이 없을 때 앱이 보내는 최신 메시지 조회
  savedMessages: [] as AnonymousChatMessage[],
  getMessages: vi.fn(),
}));

vi.mock("@/lib/api/anonymousChatRoom", async (importOriginal) => ({
  ...(await importOriginal<typeof AnonymousChatRoomApiModule>()),
  getAnonymousChatRoomMessages: (params: { roomId: number }) => mocks.getMessages(params),
}));

vi.mock("@/lib/anonymousChatUnreadSync", () => ({
  syncAnonymousChatUnreadState: () => Promise.resolve(),
}));
// 실제 연결 대신 연결 상태와 전송 요청만 흉내 냄
vi.mock("@/lib/websocket/anonymousChatSocket", async (importOriginal) => {
  const original = await importOriginal<typeof AnonymousChatSocketModule>();

  return {
    ...original,
    openAnonymousChatSocket: () => undefined,
    closeAnonymousChatSocket: () => Promise.resolve(),
    addAnonymousChatSocketListener: (listener: AnonymousChatSocketListener) => {
      mocks.socketListeners.add(listener);

      return () => mocks.socketListeners.delete(listener);
    },
    publishAnonymousChatMessage: (request: AnonymousChatMessagePublishRequest) => {
      if (!mocks.isConnected) {
        throw new original.AnonymousChatMessagePublishError(
          "NOT_CONNECTED",
          "익명대화 연결을 확인한 뒤 다시 시도해 주세요.",
        );
      }

      mocks.published.push(request);
    },
  };
});

function connect(isReconnect = true) {
  mocks.isConnected = true;
  mocks.socketListeners.forEach((listener) => listener.onConnected?.({ isReconnect }));
}

function disconnect() {
  mocks.isConnected = false;
  mocks.socketListeners.forEach((listener) => listener.onDisconnected?.({} as CloseEvent));
}

function receiveEvent(event: object) {
  const message = { body: JSON.stringify(event) } as Parameters<
    NonNullable<AnonymousChatSocketListener["onMessage"]>
  >[0];

  mocks.socketListeners.forEach((listener) => listener.onMessage?.(message));
}

let nextMessageId = 1;

// 서버가 메시지를 저장하고 보내는 확인 이벤트
function confirmByServer(clientMessageId: string) {
  const request = mocks.published.findLast((item) => item.clientMessageId === clientMessageId);

  receiveEvent({
    type: "ANONYMOUS_CHAT_MESSAGE_SENT",
    data: {
      roomId: request?.roomId ?? ROOM_ID,
      clientMessageId,
      messageId: nextMessageId++,
      content: request?.content ?? "",
      sentAt: new Date().toISOString(),
    },
  });
}

function rejectByServer(clientMessageId: string, code: string, retryAfterSeconds?: number) {
  receiveEvent({
    type: "ANONYMOUS_CHAT_ERROR",
    code,
    message: "메시지를 보낼 수 없습니다.",
    data: { roomId: ROOM_ID, clientMessageId, retryAfterSeconds },
  });
}

// 끊긴 상태의 전송이 오류를 던져도 이후 동작을 확인할 수 있도록 메시지 ID를 스토어에서 찾음
function send(content: string, roomId = ROOM_ID) {
  try {
    sendAnonymousChatMessage({ roomId, content });
  } catch {
    // 전송 오류 여부는 별도 테스트에서 확인함
  }

  return useAnonymousChatPendingMessageStore.getState().clientMessageIdsByRoomId[roomId].at(-1)!;
}

function getPendingMessage(clientMessageId: string) {
  return useAnonymousChatPendingMessageStore.getState().messagesByClientMessageId[clientMessageId];
}

// 응답만 받지 못하고 서버에는 저장된 상황을 만듦
function saveOnServer(clientMessageId: string) {
  const request = mocks.published.findLast((item) => item.clientMessageId === clientMessageId);
  const message = {
    messageId: nextMessageId++,
    clientMessageId,
    content: request?.content ?? "",
    isMine: true,
    unreadCount: 1,
    sentAt: new Date().toISOString(),
  };

  mocks.savedMessages.push(message);

  return message;
}

function createMessagePage(): AnonymousChatRoomMessages & { targetName: string | null } {
  return {
    targetName: null,
    roomStatus: "ACTIVE",
    endedReason: null,
    endedAt: null,
    messages: [...mocks.savedMessages],
    nextCursor: null,
    hasNext: false,
  };
}

// 조회 응답을 테스트가 원하는 시점에 돌려주도록 붙잡아 둠
function holdMessagesRequest() {
  let respond: (result: "saved-list" | Error) => void = () => undefined;

  mocks.getMessages.mockImplementationOnce(
    () =>
      new Promise((resolve, reject) => {
        respond = (result) =>
          result instanceof Error ? reject(result) : resolve(createMessagePage());
      }),
  );

  return {
    respond: async (result: "saved-list" | Error = "saved-list") => {
      respond(result);
      await vi.advanceTimersByTimeAsync(0);
    },
  };
}

function getPublishedContents() {
  return mocks.published.map(({ content }) => content);
}

beforeEach(() => {
  vi.useFakeTimers();
  mocks.isConnected = true;
  mocks.published.length = 0;
  mocks.socketListeners.clear();
  mocks.savedMessages.length = 0;
  mocks.getMessages.mockReset();
  mocks.getMessages.mockImplementation(() => Promise.resolve(createMessagePage()));
  useAnonymousChatStore.getState().reset();
  render(createElement(AnonymousChatSocketInitializer));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("연결된 상태의 기존 동작", () => {
  it("메시지를 앞선 메시지의 응답을 기다리지 않고 바로 보낸다", () => {
    send("첫째");
    send("둘째");

    expect(getPublishedContents()).toEqual(["첫째", "둘째"]);
  });

  it("서버가 저장을 확인하면 대기 목록에서 제거한다", () => {
    const id = send("첫째");

    confirmByServer(id);

    expect(getPendingMessage(id)).toBeUndefined();
  });

  it("10초 동안 응답이 없고 서버에도 저장되지 않았으면 재전송할 수 있는 실패로 바꾼다", async () => {
    const id = send("첫째");

    await vi.advanceTimersByTimeAsync(RESPONSE_TIMEOUT_MS);

    expect(getPendingMessage(id)).toMatchObject({ status: "FAILED", failure: { canRetry: true } });
  });

  it("서버가 요청 제한으로 거절하면 자동으로 다시 보내지 않고 실패로 표시한다", () => {
    const id = send("첫째");

    rejectByServer(id, "COMMON_TOO_MANY_REQUESTS", 1);
    vi.advanceTimersByTime(RESPONSE_TIMEOUT_MS);

    expect(getPendingMessage(id).status).toBe("FAILED");
    expect(getPublishedContents()).toEqual(["첫째"]);
  });
});

describe("끊긴 상태의 대기", () => {
  it("끊긴 상태에서 보내면 오류 없이 대기한다", () => {
    disconnect();

    expect(() => sendAnonymousChatMessage({ roomId: ROOM_ID, content: "첫째" })).not.toThrow();

    const [id] = useAnonymousChatPendingMessageStore.getState().clientMessageIdsByRoomId[ROOM_ID];

    vi.advanceTimersByTime(RESPONSE_TIMEOUT_MS * 2);
    expect(getPendingMessage(id).status).not.toBe("FAILED");
    expect(getPublishedContents()).toEqual([]);
  });

  it("보낸 직후 끊겨 결과를 모르는 메시지는 10초가 지나도 실패로 바꾸지 않는다", () => {
    const id = send("첫째");

    disconnect();
    vi.advanceTimersByTime(RESPONSE_TIMEOUT_MS * 2);

    expect(getPendingMessage(id).status).not.toBe("FAILED");
  });

  it("5분이 지나면 재전송할 수 있는 실패로 바꾸고 다시 연결돼도 보내지 않는다", () => {
    disconnect();
    const id = send("첫째");

    vi.advanceTimersByTime(QUEUE_LIMIT_MS - 1);
    expect(getPendingMessage(id).status).not.toBe("FAILED");

    vi.advanceTimersByTime(1);
    expect(getPendingMessage(id)).toMatchObject({ status: "FAILED", failure: { canRetry: true } });

    connect();
    expect(getPublishedContents()).toEqual([]);
  });

  it("다시 연결됐다가 끊겨도 처음 보낸 시각부터 5분을 계산한다", () => {
    disconnect();
    const id = send("첫째");

    vi.advanceTimersByTime(QUEUE_LIMIT_MS - 1_000);
    connect();
    disconnect();
    expect(getPendingMessage(id).status).not.toBe("FAILED");

    vi.advanceTimersByTime(1_000);
    expect(getPendingMessage(id).status).toBe("FAILED");
  });

  it("실패한 메시지를 끊긴 상태에서 직접 재전송하면 그때부터 다시 5분을 기다린다", () => {
    disconnect();
    const id = send("첫째");

    vi.advanceTimersByTime(QUEUE_LIMIT_MS);
    expect(() => retryAnonymousChatMessage(id)).not.toThrow();

    vi.advanceTimersByTime(QUEUE_LIMIT_MS - 1);
    expect(getPendingMessage(id).status).not.toBe("FAILED");

    connect();
    expect(getPublishedContents()).toEqual(["첫째"]);
  });
});

describe("재연결 후 자동 전송", () => {
  it("앞선 메시지의 저장을 확인한 뒤 다음 메시지를 순서대로 보낸다", () => {
    disconnect();
    const ids = [send("첫째"), send("둘째"), send("셋째")];

    connect();
    expect(getPublishedContents()).toEqual(["첫째"]);

    confirmByServer(ids[0]);
    expect(getPublishedContents()).toEqual(["첫째", "둘째"]);

    confirmByServer(ids[1]);
    confirmByServer(ids[2]);
    expect(getPublishedContents()).toEqual(["첫째", "둘째", "셋째"]);
    expect(useAnonymousChatPendingMessageStore.getState().messagesByClientMessageId).toEqual({});
  });

  it("결과를 모르는 메시지는 같은 clientMessageId로 다시 보낸다", () => {
    const id = send("첫째");

    disconnect();
    connect();

    expect(mocks.published.map(({ clientMessageId }) => clientMessageId)).toEqual([id, id]);
  });

  it("대기 메시지가 남아 있으면 새로 쓴 메시지를 그 뒤에 보낸다", () => {
    disconnect();
    const ids = [send("첫째"), send("둘째")];

    connect();
    send("새 메시지");
    expect(getPublishedContents()).toEqual(["첫째"]);

    confirmByServer(ids[0]);
    confirmByServer(ids[1]);
    expect(getPublishedContents()).toEqual(["첫째", "둘째", "새 메시지"]);
  });

  it("한 방의 대기 메시지가 다른 방의 전송을 막지 않는다", () => {
    disconnect();
    send("방1 첫째");
    send("방1 둘째");
    send("방2 첫째", OTHER_ROOM_ID);

    connect();

    expect(getPublishedContents()).toEqual(["방1 첫째", "방2 첫째"]);
  });

  it("놓친 메시지 복구에서 이미 저장된 것을 확인한 메시지는 다시 보내지 않는다", () => {
    disconnect();
    const ids = [send("첫째"), send("둘째"), send("셋째")];

    connect();
    confirmAnonymousChatMessage(ids[1]);
    confirmByServer(ids[0]);

    expect(getPublishedContents()).toEqual(["첫째", "셋째"]);
  });
});

describe("자동 전송 중 예외", () => {
  it("전송 도중 다시 끊기면 다음 연결에서 남은 메시지를 순서대로 이어 보낸다", () => {
    disconnect();
    const ids = [send("첫째"), send("둘째"), send("셋째")];

    connect();
    confirmByServer(ids[0]);
    disconnect();
    connect();
    confirmByServer(ids[1]);
    confirmByServer(ids[2]);

    expect(getPublishedContents()).toEqual(["첫째", "둘째", "둘째", "셋째"]);
  });

  it("서버가 한 메시지를 거절해도 나머지를 보내고 거절된 메시지는 다시 보내지 않는다", () => {
    disconnect();
    const ids = [send("첫째"), send("둘째")];

    connect();
    rejectByServer(ids[0], "COMMON_INVALID_INPUT");
    expect(getPendingMessage(ids[0]).status).toBe("FAILED");
    expect(getPublishedContents()).toEqual(["첫째", "둘째"]);

    confirmByServer(ids[1]);
    disconnect();
    connect();
    expect(getPublishedContents()).toEqual(["첫째", "둘째"]);
  });

  it("응답이 10초 동안 없고 저장되지 않았으면 실패로 바꾸고 다음 메시지를 보낸다", async () => {
    disconnect();
    const ids = [send("첫째"), send("둘째")];

    connect();
    await vi.advanceTimersByTimeAsync(RESPONSE_TIMEOUT_MS);

    expect(getPendingMessage(ids[0]).status).toBe("FAILED");
    expect(getPublishedContents()).toEqual(["첫째", "둘째"]);
  });

  it("요청 제한에 걸리면 안내된 시간만큼 기다린 뒤 같은 메시지부터 이어 보낸다", () => {
    disconnect();
    const ids = [send("첫째"), send("둘째")];

    connect();
    rejectByServer(ids[0], "COMMON_TOO_MANY_REQUESTS", 1);
    expect(getPendingMessage(ids[0]).status).not.toBe("FAILED");

    vi.advanceTimersByTime(999);
    expect(getPublishedContents()).toEqual(["첫째"]);

    vi.advanceTimersByTime(1);
    expect(getPublishedContents()).toEqual(["첫째", "첫째"]);

    confirmByServer(ids[0]);
    expect(getPublishedContents()).toEqual(["첫째", "첫째", "둘째"]);
  });
});

const ROOM_ENDED_MESSAGE = "종료된 대화방이라 보내지 못했어요.";

// 실시간 종료 이벤트로 대화방이 끝남
function endRoomByEvent(roomId = ROOM_ID) {
  receiveEvent({
    type: "ANONYMOUS_CHAT_ROOM_ENDED",
    data: {
      roomId,
      roomStatus: "ENDED",
      endedReason: "PARTNER_LEFT",
      endedAt: new Date().toISOString(),
    },
  });
}

// 대화방을 열거나 놓친 메시지를 복구할 때 받은 방 상태로 종료를 알게 됨
function endRoomByFetchedStatus(roomStatus: "ENDED" | "EXPIRED", roomId = ROOM_ID) {
  useAnonymousChatStore.getState().mergeRoomMessages(roomId, {
    roomStatus,
    endedReason: roomStatus === "ENDED" ? "PARTNER_LEFT" : null,
    endedAt: new Date().toISOString(),
    messages: [],
    nextCursor: null,
    hasNext: false,
  });
}

const roomEndCases = [
  ["실시간 종료 이벤트", () => endRoomByEvent()],
  ["조회한 방 상태 ENDED", () => endRoomByFetchedStatus("ENDED")],
  ["조회한 방 상태 EXPIRED", () => endRoomByFetchedStatus("EXPIRED")],
] as const;

describe("대화방 종료", () => {
  it.each(roomEndCases)(
    "%s로 끝나면 대기 메시지를 재전송할 수 없는 실패로 바꾼다",
    (_, endRoom) => {
      disconnect();
      const ids = [send("첫째"), send("둘째")];

      endRoom();

      ids.forEach((id) =>
        expect(getPendingMessage(id)).toMatchObject({
          status: "FAILED",
          failure: { canRetry: false, message: ROOM_ENDED_MESSAGE },
        }),
      );
    },
  );

  it("종료된 방의 대기 메시지는 다시 연결돼도 보내지 않는다", () => {
    disconnect();
    send("첫째");

    endRoomByEvent();
    connect();

    expect(getPublishedContents()).toEqual([]);
  });

  it("자동 전송 중에 끝나면 남은 메시지를 보내지 않는다", () => {
    disconnect();
    const ids = [send("첫째"), send("둘째"), send("셋째")];

    connect();
    endRoomByEvent();
    confirmByServer(ids[0]);

    expect(getPublishedContents()).toEqual(["첫째"]);
    expect(getPendingMessage(ids[1]).status).toBe("FAILED");
    expect(getPendingMessage(ids[2]).status).toBe("FAILED");
  });

  it("서버 응답을 기다리던 메시지는 실패로 바꾸지 않고 응답을 기다린다", () => {
    const id = send("첫째");

    endRoomByEvent();
    expect(getPendingMessage(id).status).toBe("SENDING");

    confirmByServer(id);
    expect(getPendingMessage(id)).toBeUndefined();
  });

  it("서버 응답을 기다리던 메시지가 응답 없이 10초가 지나고 저장되지 않았으면 재전송할 수 없는 실패로 바꾼다", async () => {
    const id = send("첫째");

    endRoomByEvent();
    await vi.advanceTimersByTimeAsync(RESPONSE_TIMEOUT_MS);

    expect(getPendingMessage(id)).toMatchObject({ status: "FAILED", failure: { canRetry: false } });
  });

  it("이미 실패한 메시지는 재전송할 수 없게 바꾼다", async () => {
    const id = send("첫째");

    await vi.advanceTimersByTimeAsync(RESPONSE_TIMEOUT_MS);
    expect(getPendingMessage(id).failure?.canRetry).toBe(true);

    endRoomByEvent();

    expect(getPendingMessage(id).failure?.canRetry).toBe(false);
    expect(() => retryAnonymousChatMessage(id)).toThrow();
  });

  it("다른 방의 대기 메시지는 그대로 둔다", () => {
    disconnect();
    const otherRoomId = send("방2 첫째", OTHER_ROOM_ID);

    endRoomByEvent(ROOM_ID);
    connect();

    expect(getPendingMessage(otherRoomId).status).toBe("SENDING");
    expect(getPublishedContents()).toEqual(["방2 첫째"]);
  });
});

describe("대화방 퇴장", () => {
  it("나간 방의 대기 메시지와 타이머를 모두 정리한다", () => {
    disconnect();
    send("첫째");
    send("둘째");

    discardAnonymousChatRoomMessages(ROOM_ID);

    expect(useAnonymousChatPendingMessageStore.getState().clientMessageIdsByRoomId[ROOM_ID]).toBe(
      undefined,
    );
    expect(vi.getTimerCount()).toBe(0);

    connect();
    expect(getPublishedContents()).toEqual([]);
  });

  it("자동 전송 중에 나가면 다른 방의 자동 전송은 계속한다", () => {
    disconnect();
    send("방1 첫째");
    const otherIds = [send("방2 첫째", OTHER_ROOM_ID), send("방2 둘째", OTHER_ROOM_ID)];

    connect();
    discardAnonymousChatRoomMessages(ROOM_ID);
    confirmByServer(otherIds[0]);

    expect(getPublishedContents()).toEqual(["방1 첫째", "방2 첫째", "방2 둘째"]);
  });
});

describe("놓친 메시지 복구와의 순서", () => {
  it("복구할 방은 다시 연결돼도 복구가 끝난 뒤에 대기 메시지를 보낸다", () => {
    registerAnonymousChatRoomRecovery(ROOM_ID);
    disconnect();
    send("첫째");

    connect();
    expect(getPublishedContents()).toEqual([]);

    completeAnonymousChatRoomRecovery(ROOM_ID);
    expect(getPublishedContents()).toEqual(["첫째"]);
  });

  it("복구 중에 대화방이 끝난 것을 알게 되면 대기 메시지를 보내지 않는다", () => {
    registerAnonymousChatRoomRecovery(ROOM_ID);
    disconnect();
    const id = send("첫째");

    connect();
    endRoomByFetchedStatus("ENDED");
    completeAnonymousChatRoomRecovery(ROOM_ID);

    expect(getPublishedContents()).toEqual([]);
    expect(getPendingMessage(id).failure?.message).toBe(ROOM_ENDED_MESSAGE);
  });

  it("복구를 기다리는 동안 새로 쓴 메시지는 대기 메시지 뒤에 보낸다", () => {
    registerAnonymousChatRoomRecovery(ROOM_ID);
    disconnect();
    const id = send("첫째");

    connect();
    send("새 메시지");
    completeAnonymousChatRoomRecovery(ROOM_ID);
    confirmByServer(id);

    expect(getPublishedContents()).toEqual(["첫째", "새 메시지"]);
  });

  it("복구하지 않는 방은 기다리지 않고 바로 보낸다", () => {
    registerAnonymousChatRoomRecovery(ROOM_ID);
    disconnect();
    send("방2 첫째", OTHER_ROOM_ID);

    connect();

    expect(getPublishedContents()).toEqual(["방2 첫째"]);
  });

  it("첫 연결에서는 복구하지 않으므로 기다리지 않는다", () => {
    registerAnonymousChatRoomRecovery(ROOM_ID);
    mocks.isConnected = false;
    send("첫째");

    connect(false);

    expect(getPublishedContents()).toEqual(["첫째"]);
  });

  it("복구가 끝나기 전에 화면을 나가면 기다리지 않고 보낸다", () => {
    const unregister = registerAnonymousChatRoomRecovery(ROOM_ID);
    disconnect();
    send("첫째");

    connect();
    unregister();

    expect(getPublishedContents()).toEqual(["첫째"]);
  });
});

describe("응답이 없는 메시지의 저장 확인", () => {
  it("10초 동안 응답이 없으면 그 대화방의 최신 메시지를 조회해 저장 여부를 확인한다", async () => {
    send("첫째");

    await vi.advanceTimersByTimeAsync(RESPONSE_TIMEOUT_MS - 1);
    expect(mocks.getMessages).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(mocks.getMessages).toHaveBeenCalledWith(expect.objectContaining({ roomId: ROOM_ID }));
  });

  it("확인하는 동안에는 전송 중으로 유지한다", async () => {
    const id = send("첫째");

    holdMessagesRequest();
    await vi.advanceTimersByTimeAsync(RESPONSE_TIMEOUT_MS);

    expect(getPendingMessage(id).status).toBe("SENDING");
  });

  it("서버에 저장돼 있으면 실패로 바꾸지 않고 보낸 메시지로 확정한다", async () => {
    const id = send("첫째");
    const saved = saveOnServer(id);

    await vi.advanceTimersByTimeAsync(RESPONSE_TIMEOUT_MS);

    expect(getPendingMessage(id)).toBeUndefined();
    expect(useAnonymousChatStore.getState().messagesById[saved.messageId]).toMatchObject({
      clientMessageId: id,
      content: "첫째",
      isMine: true,
    });
    expect(getPublishedContents()).toEqual(["첫째"]);
  });

  it("저장을 확인하면 대화방 화면이 표시할 수 있도록 보낸 메시지 이벤트를 알린다", async () => {
    const events: AnonymousChatEvent[] = [];
    const removeHandler = addAnonymousChatEventHandler((event) => events.push(event));
    const id = send("첫째");
    const saved = saveOnServer(id);

    await vi.advanceTimersByTimeAsync(RESPONSE_TIMEOUT_MS);
    removeHandler();

    expect(events).toEqual([
      {
        type: "ANONYMOUS_CHAT_MESSAGE_SENT",
        data: {
          roomId: ROOM_ID,
          clientMessageId: id,
          messageId: saved.messageId,
          content: "첫째",
          sentAt: saved.sentAt,
        },
      },
    ]);
  });

  it("조회에 실패하면 재전송할 수 있는 실패로 바꾼다", async () => {
    const id = send("첫째");

    mocks.getMessages.mockRejectedValueOnce(new Error("조회 실패"));
    await vi.advanceTimersByTimeAsync(RESPONSE_TIMEOUT_MS);

    expect(getPendingMessage(id)).toMatchObject({ status: "FAILED", failure: { canRetry: true } });
  });

  it("확인하는 동안 늦게 온 저장 확인은 한 번만 반영하고 조회 결과는 무시한다", async () => {
    const events: AnonymousChatEvent[] = [];
    const removeHandler = addAnonymousChatEventHandler((event) => events.push(event));
    const id = send("첫째");
    const request = holdMessagesRequest();

    await vi.advanceTimersByTimeAsync(RESPONSE_TIMEOUT_MS);
    confirmByServer(id);
    await request.respond();
    removeHandler();

    expect(getPendingMessage(id)).toBeUndefined();
    expect(events.filter((event) => event.type === "ANONYMOUS_CHAT_MESSAGE_SENT")).toHaveLength(1);
  });

  it("확인하는 동안 끊기고 저장돼 있었으면 다시 연결돼도 보내지 않는다", async () => {
    const id = send("첫째");
    const request = holdMessagesRequest();

    await vi.advanceTimersByTimeAsync(RESPONSE_TIMEOUT_MS);
    disconnect();
    saveOnServer(id);
    await request.respond();
    connect();

    expect(getPendingMessage(id)).toBeUndefined();
    expect(getPublishedContents()).toEqual(["첫째"]);
  });

  it("확인하는 동안 끊기고 저장되지 않았으면 실패로 바꾸지 않고 다시 연결되면 보낸다", async () => {
    const id = send("첫째");
    const request = holdMessagesRequest();

    await vi.advanceTimersByTimeAsync(RESPONSE_TIMEOUT_MS);
    disconnect();
    await request.respond();
    expect(getPendingMessage(id).status).toBe("QUEUED");

    connect();
    expect(getPublishedContents()).toEqual(["첫째", "첫째"]);
  });

  it("다시 보낸 뒤의 응답 대기 중에 이전 확인 결과가 도착하면 무시한다", async () => {
    const id = send("첫째");
    const request = holdMessagesRequest();

    await vi.advanceTimersByTimeAsync(RESPONSE_TIMEOUT_MS);
    disconnect();
    connect();
    await request.respond();

    expect(getPendingMessage(id).status).toBe("SENDING");
  });

  it("대기 메시지는 앞선 메시지의 저장을 확인한 뒤 이어서 보낸다", async () => {
    disconnect();
    const ids = [send("첫째"), send("둘째")];

    connect();
    const request = holdMessagesRequest();
    await vi.advanceTimersByTimeAsync(RESPONSE_TIMEOUT_MS);
    expect(getPublishedContents()).toEqual(["첫째"]);

    saveOnServer(ids[0]);
    await request.respond();

    expect(getPendingMessage(ids[0])).toBeUndefined();
    expect(getPublishedContents()).toEqual(["첫째", "둘째"]);
  });

  it("끊긴 뒤 대화방이 끝나 실패로 바뀐 메시지도 저장된 것이 확인되면 실패로 남기지 않는다", () => {
    const id = send("첫째");

    disconnect();
    endRoomByFetchedStatus("ENDED");
    expect(getPendingMessage(id).status).toBe("FAILED");

    confirmAnonymousChatMessage(id);
    expect(getPendingMessage(id)).toBeUndefined();
  });
});
