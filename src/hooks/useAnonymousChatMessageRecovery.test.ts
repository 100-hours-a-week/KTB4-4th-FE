// 재연결 시 놓친 메시지를 복구하는 훅의 동작 검증
import { act, renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useAnonymousChatMessageRecovery } from "@/hooks/useAnonymousChatMessageRecovery";
import type { AnonymousChatSocketListener } from "@/lib/websocket/anonymousChatSocket";
import { useAnonymousChatPendingMessageStore } from "@/stores/anonymousChatPendingMessageStore";
import { useAnonymousChatStore } from "@/stores/anonymousChatStore";
import { server } from "@/testing/msw/server";

const ROOM_ID = 1;

const mocks = vi.hoisted(() => ({
  router: { replace: vi.fn() },
  toast: { showToast: vi.fn() },
  socketListeners: new Set<AnonymousChatSocketListener>(),
  delivery: {
    completeRecovery: vi.fn(),
    registerRecovery: vi.fn(),
    unregisterRecovery: vi.fn(),
  },
}));

// 훅의 effect가 다시 실행되지 않도록 렌더링마다 같은 객체를 반환함
vi.mock("next/navigation", () => ({ useRouter: () => mocks.router }));
vi.mock("@/contexts/ToastContext", () => ({ useToastContext: () => mocks.toast }));
// 복구가 끝났다고 전송 모듈에 알리는 시점만 기록함
vi.mock("@/lib/websocket/anonymousChatMessageDelivery", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  registerAnonymousChatRoomRecovery: (roomId: number) => {
    mocks.delivery.registerRecovery(roomId);

    return () => mocks.delivery.unregisterRecovery(roomId);
  },
  completeAnonymousChatRoomRecovery: mocks.delivery.completeRecovery,
}));
vi.mock("@/lib/websocket/anonymousChatSocket", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  addAnonymousChatSocketListener: (listener: AnonymousChatSocketListener) => {
    mocks.socketListeners.add(listener);

    return () => mocks.socketListeners.delete(listener);
  },
}));

function emitConnected(isReconnect: boolean) {
  mocks.socketListeners.forEach((listener) => listener.onConnected?.({ isReconnect }));
}

// 가짜 타이머를 쓰는 테스트에서도 실제 시간으로 기다리기 위해 원래 함수를 보관함
const realSetTimeout = globalThis.setTimeout;

// 추가 요청이 없다는 것을 확인하기 위해 요청이 나갈 만큼 기다림
function waitForPossibleRequest() {
  return new Promise((resolve) => realSetTimeout(resolve, 50));
}

function createMessageIds(first: number, last: number) {
  return Array.from({ length: last - first + 1 }, (_, index) => first + index);
}

// 실제 서버처럼 clientMessageId는 내 메시지에만 포함함
function createResponseItem(messageId: number, ownClientMessageId?: string) {
  return {
    messageId,
    clientMessageId: ownClientMessageId ?? null,
    sender: ownClientMessageId ? "ME" : "OTHER",
    content: `메시지 ${messageId}`,
    unreadCount: 0,
    sentAt: "2026-12-21T00:00:00+09:00",
  };
}

function createErrorResponse(status: number, message: string, headers?: HeadersInit) {
  return HttpResponse.json({ message, data: null }, { status, headers });
}

interface MessageServerOptions {
  // 응답을 반환하면 해당 순번(1부터)의 요청은 그 응답으로 실패시킴
  getFailure?: (requestNumber: number) => Response | undefined;
  // 내가 보낸 메시지의 messageId와 clientMessageId
  ownClientMessageIds?: Record<number, string>;
}

// 저장된 메시지를 실제 서버처럼 나눠 응답하고 받은 요청의 쿼리를 기록함
function mockMessageServer(
  messageIds: number[],
  { getFailure, ownClientMessageIds = {} }: MessageServerOptions = {},
) {
  const requests: string[] = [];

  server.use(
    http.get("*/api/v1/anonymous-chats/:roomId/messages", ({ request }) => {
      const { search, searchParams } = new URL(request.url);
      const size = Number(searchParams.get("size"));
      const afterMessageId = searchParams.get("afterMessageId");
      const items = messageIds.map((messageId) =>
        createResponseItem(messageId, ownClientMessageIds[messageId]),
      );
      // afterMessageId 조회는 오래된 순, 최신 조회는 최신순으로 반환함
      const candidates = afterMessageId
        ? items.filter(({ messageId }) => messageId > Number(afterMessageId))
        : items.toReversed();
      const page = candidates.slice(0, size);
      const hasNext = candidates.length > size;

      requests.push(search);

      const failure = getFailure?.(requests.length);

      if (failure) return failure;

      return HttpResponse.json({
        message: "익명대화 메시지를 조회했습니다.",
        data: {
          targetName: null,
          roomStatus: "ACTIVE",
          endedReason: null,
          endedAt: null,
          items: page,
        },
        nextCursor: hasNext && !afterMessageId ? `cursor-${page.at(-1)?.messageId}` : null,
        hasNext,
      });
    }),
  );

  return requests;
}

function storeMessages(messageIds: number[]) {
  useAnonymousChatStore.getState().mergeRoomMessages(ROOM_ID, {
    roomStatus: "ACTIVE",
    endedReason: null,
    endedAt: null,
    messages: messageIds.map((messageId) => {
      const { content, unreadCount, sentAt } = createResponseItem(messageId);

      return { messageId, content, isMine: false, unreadCount, sentAt };
    }),
    nextCursor: null,
    hasNext: false,
  });
}

function addPendingMessage(clientMessageId: string) {
  useAnonymousChatPendingMessageStore.getState().addPendingMessage({
    roomId: ROOM_ID,
    clientMessageId,
    content: "보낸 메시지",
    sentAt: "2026-12-21T00:00:00+09:00",
    lastAttemptAt: "2026-12-21T00:00:00+09:00",
  });
}

function getPendingMessageIds() {
  return useAnonymousChatPendingMessageStore.getState().clientMessageIdsByRoomId[ROOM_ID] ?? [];
}

function getStoredMessageIds() {
  return useAnonymousChatStore.getState().messageIdsByRoomId[ROOM_ID];
}

function renderRecovery() {
  const onRecovered = vi.fn();

  const { result, unmount } = renderHook(() =>
    useAnonymousChatMessageRecovery(ROOM_ID, onRecovered),
  );

  return { onRecovered, result, unmount };
}

beforeEach(() => {
  Object.values(mocks.delivery).forEach((mock) => mock.mockClear());
  useAnonymousChatStore.getState().reset();
  useAnonymousChatPendingMessageStore.getState().reset();
});

// 아래 도우미는 setTimeout만 가짜로 바꾼 테스트에서 사용함
// 시각은 그대로 두고 MSW가 쓰는 0초 타이머만 실행하며 진행 중인 요청과 응답 처리를 끝냄
async function settleRequests() {
  for (let count = 0; count < 5; count += 1) {
    vi.advanceTimersByTime(0);
    await new Promise((resolve) => realSetTimeout(resolve, 10));
  }
}

// expect.poll과 waitFor는 가짜 시각을 움직이므로 사용하지 않고 조건이 맞을 때까지 직접 기다림
async function waitUntil(isDone: () => boolean) {
  for (let count = 0; count < 20 && !isDone(); count += 1) {
    await settleRequests();
  }

  expect(isDone()).toBe(true);
}

// failedCount번째 요청이 실패한 뒤 정확히 delayMs가 지났을 때만 다음 요청을 보내는지 확인함
async function expectRetryAfter(requests: string[], failedCount: number, delayMs: number) {
  await waitUntil(() => requests.length === failedCount);
  await settleRequests();

  vi.advanceTimersByTime(delayMs - 1);
  await settleRequests();
  expect(requests).toHaveLength(failedCount);

  vi.advanceTimersByTime(1);
  await waitUntil(() => requests.length > failedCount);
}

// 가장 긴 재시도 대기 시간이 지나도 요청이 늘지 않는지 확인함
async function expectNoRetry(requests: string[], requestCount: number) {
  await settleRequests();
  vi.advanceTimersByTime(10_000);
  await settleRequests();
  expect(requests).toHaveLength(requestCount);
}

describe("재연결 감지", () => {
  it("첫 연결에서는 메시지를 다시 조회하지 않음", async () => {
    const requests = mockMessageServer([10, 11]);
    storeMessages([10]);
    const { onRecovered } = renderRecovery();

    emitConnected(false);
    await waitForPossibleRequest();

    expect(mocks.socketListeners.size).toBe(1);
    expect(requests).toEqual([]);
    expect(onRecovered).not.toHaveBeenCalled();
  });

  it("재연결되면 마지막 메시지 이후를 한 번 조회해 스토어에 반영함", async () => {
    const requests = mockMessageServer([9, 10, 11, 12]);
    storeMessages([9, 10]);
    const { onRecovered } = renderRecovery();

    emitConnected(true);
    await waitFor(() => expect(onRecovered).toHaveBeenCalled());

    expect(requests).toEqual(["?afterMessageId=10&size=50"]);
    expect(getStoredMessageIds()).toEqual([9, 10, 11, 12]);
    expect(onRecovered.mock.calls).toEqual([
      [{ roomStatus: "ACTIVE", endedReason: null, endedAt: null }],
    ]);
    expect(mocks.toast.showToast).not.toHaveBeenCalled();
  });
});

describe("놓친 메시지 조회", () => {
  it("여러 페이지면 받은 마지막 메시지 이후를 이어서 조회함", async () => {
    const requests = mockMessageServer(createMessageIds(1, 130));
    storeMessages([10]);
    const { onRecovered } = renderRecovery();

    emitConnected(true);
    await waitFor(() => expect(onRecovered).toHaveBeenCalledTimes(3));
    await waitForPossibleRequest();

    expect(requests).toEqual([
      "?afterMessageId=10&size=50",
      "?afterMessageId=60&size=50",
      "?afterMessageId=110&size=50",
    ]);
    expect(getStoredMessageIds()).toEqual(createMessageIds(10, 130));
  });

  it("10페이지로 모두 받으면 목록을 교체하지 않음", async () => {
    const requests = mockMessageServer(createMessageIds(1, 510));
    storeMessages([10]);
    const { onRecovered } = renderRecovery();

    emitConnected(true);
    await waitFor(() => expect(onRecovered).toHaveBeenCalledTimes(10));
    await waitForPossibleRequest();

    expect(requests).toHaveLength(10);
    expect(requests.at(-1)).toBe("?afterMessageId=460&size=50");
    expect(getStoredMessageIds()).toEqual(createMessageIds(10, 510));
  });

  it("응답을 기다리는 동안 방 목록을 새로 불러오기 시작하면 이전 구간을 섞지 않음", async () => {
    const requests = mockMessageServer(createMessageIds(1, 200));
    storeMessages([10]);
    const { onRecovered } = renderRecovery();

    emitConnected(true);
    // 방 화면에서 다시 시도를 눌러 최신 페이지로 새로 시작한 상황
    useAnonymousChatStore.getState().finishRoomRecovery(ROOM_ID);
    await waitFor(() => expect(requests).toHaveLength(1));
    await waitForPossibleRequest();

    expect(requests).toHaveLength(1);
    expect(getStoredMessageIds()).toEqual([10]);
    expect(onRecovered).not.toHaveBeenCalled();
  });

  it("이전 재연결에서 10페이지를 받았어도 다음 재연결에서 다시 이어서 조회함", async () => {
    const requests = mockMessageServer(createMessageIds(1, 510));
    storeMessages([10]);
    const { onRecovered } = renderRecovery();

    emitConnected(true);
    await waitFor(() => expect(onRecovered).toHaveBeenCalledTimes(10));
    emitConnected(true);
    await waitFor(() => expect(onRecovered).toHaveBeenCalledTimes(11));

    expect(requests.at(-1)).toBe("?afterMessageId=510&size=50");
    expect(getStoredMessageIds()).toEqual(createMessageIds(10, 510));
  });

  it("10페이지를 넘으면 최신 페이지로 목록과 이전 메시지 조회 기준을 교체함", async () => {
    const requests = mockMessageServer(createMessageIds(1, 511));
    storeMessages([10]);
    const { onRecovered } = renderRecovery();

    emitConnected(true);
    await waitFor(() => expect(onRecovered).toHaveBeenCalledTimes(11));
    await waitForPossibleRequest();

    expect(requests).toHaveLength(11);
    expect(requests.at(-1)).toBe("?size=20");
    expect(getStoredMessageIds()).toEqual(createMessageIds(492, 511));
    expect(useAnonymousChatStore.getState().recoveryAfterMessageIdByRoomId).toEqual({});
    expect(useAnonymousChatStore.getState().roomsById[ROOM_ID]).toMatchObject({
      nextCursor: "cursor-492",
      hasNext: true,
    });
    expect(onRecovered).toHaveBeenLastCalledWith({
      roomStatus: "ACTIVE",
      endedReason: null,
      endedAt: null,
      pagination: { nextCursor: "cursor-492", hasNext: true },
    });
  });

  it("저장된 메시지가 없으면 최신 페이지를 조회함", async () => {
    const requests = mockMessageServer(createMessageIds(1, 30));
    const { onRecovered } = renderRecovery();

    emitConnected(true);
    await waitFor(() => expect(onRecovered).toHaveBeenCalled());
    await waitForPossibleRequest();

    expect(requests).toEqual(["?size=20"]);
    expect(getStoredMessageIds()).toEqual(createMessageIds(11, 30));
    expect(onRecovered.mock.calls).toEqual([
      [
        {
          roomStatus: "ACTIVE",
          endedReason: null,
          endedAt: null,
          pagination: { nextCursor: "cursor-11", hasNext: true },
        },
      ],
    ]);
  });
});

describe("조회 실패 처리", () => {
  // 재시도 대기 시간만 빨리 감도록 타이머만 가짜로 바꿈
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("중간 페이지에서 실패하면 1초 뒤 그 페이지부터 이어서 조회함", async () => {
    const requests = mockMessageServer(createMessageIds(1, 130), {
      getFailure: (requestNumber) =>
        requestNumber === 2 ? createErrorResponse(503, "일시적인 오류입니다.") : undefined,
    });
    storeMessages([10]);
    const { onRecovered } = renderRecovery();

    emitConnected(true);
    await expectRetryAfter(requests, 2, 1_000);
    await waitUntil(() => onRecovered.mock.calls.length === 3);

    expect(requests).toEqual([
      "?afterMessageId=10&size=50",
      "?afterMessageId=60&size=50",
      "?afterMessageId=60&size=50",
      "?afterMessageId=110&size=50",
    ]);
    expect(getStoredMessageIds()).toEqual(createMessageIds(10, 130));
    expect(mocks.toast.showToast).not.toHaveBeenCalled();
  });

  it("요청 제한이면 서버가 알려준 시간만큼 기다린 뒤 재시도함", async () => {
    const requests = mockMessageServer([10, 11], {
      getFailure: (requestNumber) =>
        requestNumber === 1
          ? createErrorResponse(429, "요청이 너무 많습니다.", { "Retry-After": "7" })
          : undefined,
    });
    storeMessages([10]);
    const { onRecovered } = renderRecovery();

    emitConnected(true);
    await expectRetryAfter(requests, 1, 7_000);
    await waitUntil(() => onRecovered.mock.calls.length === 1);

    expect(requests).toHaveLength(2);
    expect(getStoredMessageIds()).toEqual([10, 11]);
  });

  it("계속 실패하면 1초·2초·4초 뒤 재시도하고 토스트 대신 복구 실패 상태를 알림", async () => {
    const requests = mockMessageServer([10, 11], {
      getFailure: () => createErrorResponse(500, "서버 오류입니다."),
    });
    storeMessages([10]);
    const { onRecovered, result } = renderRecovery();

    emitConnected(true);
    await expectRetryAfter(requests, 1, 1_000);
    expect(result.current.hasRecoveryFailed).toBe(false);
    await expectRetryAfter(requests, 2, 2_000);
    await expectRetryAfter(requests, 3, 4_000);
    await waitUntil(() => result.current.hasRecoveryFailed);

    await expectNoRetry(requests, 4);
    expect(mocks.toast.showToast).not.toHaveBeenCalled();
    expect(onRecovered).not.toHaveBeenCalled();
    expect(getStoredMessageIds()).toEqual([10]);
  });

  it("로그인이 만료되고 토큰 재발급도 실패하면 로그인 화면으로 이동함", async () => {
    server.use(
      http.get("*/api/v1/auth/csrf", () =>
        HttpResponse.json({ message: "CSRF 토큰을 발급했습니다.", data: { token: "test" } }),
      ),
      http.post("*/api/v1/auth/refresh", () => createErrorResponse(401, "로그인이 필요합니다.")),
    );
    const requests = mockMessageServer([10, 11], {
      getFailure: () => createErrorResponse(401, "로그인이 필요합니다."),
    });
    storeMessages([10]);
    renderRecovery();

    emitConnected(true);
    await waitUntil(() => mocks.router.replace.mock.calls.length > 0);

    await expectNoRetry(requests, 1);
    expect(mocks.router.replace.mock.calls).toEqual([["/login"]]);
    expect(mocks.toast.showToast).not.toHaveBeenCalled();
  });

  it("온보딩이 필요하면 온보딩 화면으로 이동함", async () => {
    const requests = mockMessageServer([10, 11], {
      getFailure: () => createErrorResponse(403, "온보딩 진행이 필요합니다."),
    });
    storeMessages([10]);
    renderRecovery();

    emitConnected(true);
    await waitUntil(() => mocks.router.replace.mock.calls.length > 0);

    await expectNoRetry(requests, 1);
    expect(mocks.router.replace.mock.calls).toEqual([["/onboarding"]]);
    expect(mocks.toast.showToast).not.toHaveBeenCalled();
  });

  // 복구에 실패한 상태에서 실시간 메시지를 받은 뒤 서버가 정상으로 돌아오고 다시 연결됨
  function receiveMessageAndReconnect(messageId: number) {
    const { content, unreadCount, sentAt } = createResponseItem(messageId);

    useAnonymousChatStore.getState().applyRealtimeMessage({
      roomId: ROOM_ID,
      messageId,
      content,
      isMine: false,
      unreadCount,
      sentAt,
    });
    emitConnected(true);
  }

  it("재시도 대기 중 새 메시지를 받고 다시 연결돼도 처음 기준부터 조회함", async () => {
    const requests = mockMessageServer(createMessageIds(1, 50), {
      getFailure: (requestNumber) =>
        requestNumber === 1 ? createErrorResponse(503, "일시적인 오류입니다.") : undefined,
    });
    storeMessages([10]);
    const { onRecovered } = renderRecovery();

    emitConnected(true);
    await waitUntil(() => requests.length === 1);
    await settleRequests();
    receiveMessageAndReconnect(50);
    await waitUntil(() => onRecovered.mock.calls.length > 0);

    expect(requests.at(-1)).toBe("?afterMessageId=10&size=50");
    expect(getStoredMessageIds()).toEqual(createMessageIds(10, 50));
  });

  it("재시도가 모두 실패한 뒤 새 메시지를 받고 다시 연결돼도 처음 기준부터 조회함", async () => {
    const requests = mockMessageServer(createMessageIds(1, 50), {
      getFailure: (requestNumber) =>
        requestNumber <= 4 ? createErrorResponse(503, "일시적인 오류입니다.") : undefined,
    });
    storeMessages([10]);
    const { onRecovered, result } = renderRecovery();

    emitConnected(true);
    await expectRetryAfter(requests, 1, 1_000);
    await expectRetryAfter(requests, 2, 2_000);
    await expectRetryAfter(requests, 3, 4_000);
    await waitUntil(() => result.current.hasRecoveryFailed);
    receiveMessageAndReconnect(50);
    await waitUntil(() => onRecovered.mock.calls.length > 0);

    expect(requests.at(-1)).toBe("?afterMessageId=10&size=50");
    expect(getStoredMessageIds()).toEqual(createMessageIds(10, 50));
  });

  it("일부 페이지를 받은 뒤 실패하면 다음 재연결에서 받은 곳 이후부터 조회함", async () => {
    const requests = mockMessageServer(createMessageIds(1, 130), {
      getFailure: (requestNumber) =>
        requestNumber === 2 ? createErrorResponse(503, "일시적인 오류입니다.") : undefined,
    });
    storeMessages([10]);
    const { onRecovered } = renderRecovery();

    emitConnected(true);
    await waitUntil(() => requests.length === 2);
    await settleRequests();
    receiveMessageAndReconnect(130);
    await waitUntil(() => onRecovered.mock.calls.length === 3);

    expect(requests).toEqual([
      "?afterMessageId=10&size=50",
      "?afterMessageId=60&size=50",
      "?afterMessageId=60&size=50",
      "?afterMessageId=110&size=50",
    ]);
    expect(getStoredMessageIds()).toEqual(createMessageIds(10, 130));
  });

  it("저장된 메시지 없이 실패한 복구는 새 메시지를 받아도 최신 페이지로 교체함", async () => {
    const requests = mockMessageServer(createMessageIds(1, 50), {
      getFailure: (requestNumber) =>
        requestNumber === 1 ? createErrorResponse(503, "일시적인 오류입니다.") : undefined,
    });
    const { onRecovered } = renderRecovery();

    emitConnected(true);
    await waitUntil(() => requests.length === 1);
    await settleRequests();
    receiveMessageAndReconnect(50);
    await waitUntil(() => onRecovered.mock.calls.length > 0);

    expect(requests).toEqual(["?size=20", "?size=20"]);
    expect(getStoredMessageIds()).toEqual(createMessageIds(31, 50));
  });

  it("복구가 끝난 뒤 다시 연결되면 새로 받은 마지막 메시지부터 조회함", async () => {
    const requests = mockMessageServer(createMessageIds(1, 50));
    storeMessages([48]);
    const { onRecovered } = renderRecovery();

    emitConnected(true);
    await waitUntil(() => onRecovered.mock.calls.length === 1);
    receiveMessageAndReconnect(51);
    await waitUntil(() => onRecovered.mock.calls.length === 2);

    expect(requests).toEqual(["?afterMessageId=48&size=50", "?afterMessageId=51&size=50"]);
  });

  it("재시도를 기다리는 중 화면을 나가면 더 이상 조회하지 않음", async () => {
    const requests = mockMessageServer([10, 11], {
      getFailure: () => createErrorResponse(503, "일시적인 오류입니다."),
    });
    storeMessages([10]);
    const { unmount } = renderRecovery();

    emitConnected(true);
    await waitUntil(() => requests.length === 1);
    await settleRequests();
    unmount();

    await expectNoRetry(requests, 1);
    expect(mocks.socketListeners.size).toBe(0);
    expect(mocks.toast.showToast).not.toHaveBeenCalled();
  });
});

describe("전송 대기 메시지 정리", () => {
  it("전송 중인 메시지가 서버에 저장돼 있으면 대기 목록에서 제거함", async () => {
    mockMessageServer([10, 11, 12], { ownClientMessageIds: { 11: "saved" } });
    storeMessages([10]);
    addPendingMessage("saved");
    const { onRecovered } = renderRecovery();

    emitConnected(true);
    await waitFor(() => expect(onRecovered).toHaveBeenCalled());

    expect(getPendingMessageIds()).toEqual([]);
    expect(getStoredMessageIds()).toEqual([10, 11, 12]);
    expect(useAnonymousChatStore.getState().messagesById[11]).toMatchObject({
      clientMessageId: "saved",
      isMine: true,
    });
  });

  it("실패로 표시된 메시지도 서버에 저장돼 있으면 대기 목록에서 제거함", async () => {
    mockMessageServer([10, 11], { ownClientMessageIds: { 11: "saved" } });
    storeMessages([10]);
    addPendingMessage("saved");
    useAnonymousChatPendingMessageStore.getState().markPendingMessageFailed("saved", {
      code: "RESPONSE_TIMEOUT",
      message: "메시지 전송 결과를 확인하지 못했습니다. 다시 시도해 주세요.",
      failedAt: "2026-12-21T00:00:10+09:00",
      canRetry: true,
    });
    const { onRecovered } = renderRecovery();

    emitConnected(true);
    await waitFor(() => expect(onRecovered).toHaveBeenCalled());

    expect(getPendingMessageIds()).toEqual([]);
    expect(getStoredMessageIds()).toEqual([10, 11]);
  });

  it("서버에 저장되지 않은 메시지는 대기 목록에 그대로 유지함", async () => {
    mockMessageServer([10, 11, 12], { ownClientMessageIds: { 11: "saved" } });
    storeMessages([10]);
    addPendingMessage("saved");
    addPendingMessage("unsaved");
    const { onRecovered } = renderRecovery();

    emitConnected(true);
    await waitFor(() => expect(onRecovered).toHaveBeenCalled());

    expect(getPendingMessageIds()).toEqual(["unsaved"]);
    expect(
      useAnonymousChatPendingMessageStore.getState().messagesByClientMessageId.unsaved,
    ).toMatchObject({ status: "SENDING", failure: null });
  });

  it("최신 페이지로 목록을 교체할 때도 저장된 메시지만 제거함", async () => {
    const requests = mockMessageServer([10, 11], { ownClientMessageIds: { 11: "saved" } });
    addPendingMessage("saved");
    addPendingMessage("unsaved");
    const { onRecovered } = renderRecovery();

    emitConnected(true);
    await waitFor(() => expect(onRecovered).toHaveBeenCalled());

    expect(requests).toEqual(["?size=20"]);
    expect(getPendingMessageIds()).toEqual(["unsaved"]);
    expect(getStoredMessageIds()).toEqual([10, 11]);
  });
});

describe("대기 메시지 자동 전송과의 순서", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("화면에 있는 동안 복구할 방으로 등록하고 나가면 등록을 해제함", () => {
    const { unmount } = renderRecovery();

    expect(mocks.delivery.registerRecovery).toHaveBeenCalledWith(ROOM_ID);

    unmount();
    expect(mocks.delivery.unregisterRecovery).toHaveBeenCalledWith(ROOM_ID);
  });

  it("놓친 메시지를 모두 반영한 뒤 복구가 끝났다고 알림", async () => {
    mockMessageServer([10, 11]);
    storeMessages([10]);
    const { onRecovered } = renderRecovery();

    emitConnected(true);
    await waitUntil(() => mocks.delivery.completeRecovery.mock.calls.length === 1);

    expect(mocks.delivery.completeRecovery).toHaveBeenCalledWith(ROOM_ID);
    expect(onRecovered).toHaveBeenCalledTimes(1);
    expect(getStoredMessageIds()).toEqual([10, 11]);
  });

  it("다시 조회할 구간이 없어도 복구가 끝났다고 알림", async () => {
    mockMessageServer([10]);
    storeMessages([10]);
    useAnonymousChatStore.getState().finishRoomRecovery(ROOM_ID);
    renderRecovery();

    emitConnected(true);
    await waitUntil(() => mocks.delivery.completeRecovery.mock.calls.length === 1);
  });

  it("재시도를 기다리는 동안에는 알리지 않고 재시도가 모두 실패하면 알림", async () => {
    const requests = mockMessageServer([10, 11], {
      getFailure: () => createErrorResponse(500, "서버 오류입니다."),
    });
    storeMessages([10]);
    renderRecovery();

    emitConnected(true);
    await expectRetryAfter(requests, 1, 1_000);
    expect(mocks.delivery.completeRecovery).not.toHaveBeenCalled();

    await expectRetryAfter(requests, 2, 2_000);
    await expectRetryAfter(requests, 3, 4_000);
    await waitUntil(() => mocks.delivery.completeRecovery.mock.calls.length === 1);
  });
});

describe("복구 실패 후 직접 다시 시도", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function failRecovery(
    requests: string[],
    result: { current: { hasRecoveryFailed: boolean } },
  ) {
    emitConnected(true);
    await expectRetryAfter(requests, 1, 1_000);
    await expectRetryAfter(requests, 2, 2_000);
    await expectRetryAfter(requests, 3, 4_000);
    await waitUntil(() => result.current.hasRecoveryFailed);
  }

  it("다시 시도하면 처음 실패한 기준부터 조회하고 성공하면 실패 상태를 지움", async () => {
    const requests = mockMessageServer([10, 11, 12], {
      getFailure: (requestNumber) =>
        requestNumber <= 4 ? createErrorResponse(503, "일시적인 오류입니다.") : undefined,
    });
    storeMessages([10]);
    const { onRecovered, result } = renderRecovery();

    await failRecovery(requests, result);
    act(() => result.current.retryRecovery());
    await waitUntil(() => !result.current.hasRecoveryFailed && onRecovered.mock.calls.length > 0);

    expect(requests.at(-1)).toBe("?afterMessageId=10&size=50");
    expect(getStoredMessageIds()).toEqual([10, 11, 12]);
    expect(mocks.delivery.completeRecovery).toHaveBeenCalledWith(ROOM_ID);
  });

  it("다시 시도해도 실패하면 자동 재시도를 다시 거친 뒤 실패 상태로 돌아옴", async () => {
    const requests = mockMessageServer([10, 11], {
      getFailure: () => createErrorResponse(503, "일시적인 오류입니다."),
    });
    storeMessages([10]);
    const { result } = renderRecovery();

    await failRecovery(requests, result);
    act(() => result.current.retryRecovery());
    expect(result.current.hasRecoveryFailed).toBe(false);

    await expectRetryAfter(requests, 5, 1_000);
    await expectRetryAfter(requests, 6, 2_000);
    await expectRetryAfter(requests, 7, 4_000);
    await waitUntil(() => result.current.hasRecoveryFailed);
  });

  it("다음 재연결에서 복구가 성공해도 실패 상태를 지움", async () => {
    const requests = mockMessageServer([10, 11], {
      getFailure: (requestNumber) =>
        requestNumber <= 4 ? createErrorResponse(503, "일시적인 오류입니다.") : undefined,
    });
    storeMessages([10]);
    const { result } = renderRecovery();

    await failRecovery(requests, result);
    emitConnected(true);
    await waitUntil(() => !result.current.hasRecoveryFailed);
  });
});
