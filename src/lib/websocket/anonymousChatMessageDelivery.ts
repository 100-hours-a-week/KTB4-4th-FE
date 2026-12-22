// 익명대화 메시지의 신규 전송·재전송, 연결이 끊긴 동안의 대기, 대화방 종료 시 정리와
// 서버 응답이 없는 메시지의 저장 여부 확인 서비스
"use client";

import {
  getAnonymousChatRoomMessages,
  isAnonymousChatRoomClosed,
} from "@/lib/api/anonymousChatRoom";
import { dispatchConfirmedAnonymousChatMessage } from "@/lib/websocket/anonymousChatEvents";
import {
  addAnonymousChatSocketListener,
  AnonymousChatMessagePublishError,
  publishAnonymousChatMessage,
} from "@/lib/websocket/anonymousChatSocket";
import {
  type AnonymousChatPendingMessageFailure,
  useAnonymousChatPendingMessageStore,
} from "@/stores/anonymousChatPendingMessageStore";
import { useAnonymousChatStore } from "@/stores/anonymousChatStore";

export const ANONYMOUS_CHAT_MESSAGE_RESPONSE_TIMEOUT_MS = 10_000;
// 한참 지난 메시지가 뒤늦게 자동으로 전송되지 않도록 다시 연결되기를 기다리는 최대 시간
export const ANONYMOUS_CHAT_MESSAGE_QUEUE_LIMIT_MS = 5 * 60_000;

const RESPONSE_TIMEOUT_CODE = "RESPONSE_TIMEOUT";
const RESPONSE_TIMEOUT_MESSAGE = "메시지 전송 결과를 확인하지 못했습니다. 다시 시도해 주세요.";
const QUEUE_EXPIRED_CODE = "QUEUE_EXPIRED";
const QUEUE_EXPIRED_MESSAGE = "연결이 끊겨 메시지를 보내지 못했습니다. 다시 시도해 주세요.";
const responseTimeouts = new Map<string, ReturnType<typeof setTimeout>>();
const queueTimeouts = new Map<string, ReturnType<typeof setTimeout>>();
// 다시 연결된 뒤 대기 메시지를 하나씩 순서대로 보내는 중인 대화방
const drainingRoomIds = new Set<number>();
// 자동 전송 중 요청 제한에 걸려 서버가 안내한 시간만큼 전송을 멈춘 대화방
const rateLimitTimeouts = new Map<number, ReturnType<typeof setTimeout>>();
const RATE_LIMIT_CODE = "COMMON_TOO_MANY_REQUESTS";
const DEFAULT_RATE_LIMIT_WAIT_SECONDS = 1;
let removeSocketListener: (() => void) | null = null;
let removeRoomStatusListener: (() => void) | null = null;
// 열린 화면에서 재연결 시 놓친 메시지를 복구하는 대화방과, 그중 복구가 끝나기를 기다리는 대화방
// 복구 결과로 방 종료나 이미 저장된 내 메시지를 먼저 확인한 뒤 대기 메시지를 보내기 위함
const recoveringRoomIds = new Set<number>();
const recoveryWaitingRoomIds = new Set<number>();
const ROOM_ENDED_CODE = "ROOM_CLOSED";
const ROOM_ENDED_MESSAGE = "종료된 대화방이라 보내지 못했어요.";

export interface SendAnonymousChatMessageRequest {
  roomId: number;
  content: string;
}

export interface FailAnonymousChatMessageRequest {
  clientMessageId: string;
  code: string;
  message: string;
  canRetry: boolean;
  retryAfterSeconds?: number;
}

function clearResponseTimeout(clientMessageId: string) {
  const timeout = responseTimeouts.get(clientMessageId);

  if (timeout) {
    clearTimeout(timeout);
    responseTimeouts.delete(clientMessageId);
  }
}

function clearQueueTimeout(clientMessageId: string) {
  const timeout = queueTimeouts.get(clientMessageId);

  if (timeout) {
    clearTimeout(timeout);
    queueTimeouts.delete(clientMessageId);
  }
}

function clearMessageTimeouts(clientMessageId: string) {
  clearResponseTimeout(clientMessageId);
  clearQueueTimeout(clientMessageId);
}

function isRoomClosed(roomId: number) {
  return isAnonymousChatRoomClosed(useAnonymousChatStore.getState().roomsById[roomId]?.roomStatus);
}

const ROOM_CLOSED_FAILURE = {
  code: ROOM_ENDED_CODE,
  message: ROOM_ENDED_MESSAGE,
  canRetry: false,
} satisfies Omit<AnonymousChatPendingMessageFailure, "failedAt">;

// 종료된 대화방에는 다시 보내도 저장되지 않으므로 재전송할 수 없는 실패로 표시함
function markMessageFailed(
  clientMessageId: string,
  failure: Omit<AnonymousChatPendingMessageFailure, "failedAt">,
) {
  const pendingStore = useAnonymousChatPendingMessageStore.getState();
  const roomId = pendingStore.messagesByClientMessageId[clientMessageId]?.roomId;
  const isClosed = roomId !== undefined && isRoomClosed(roomId) && failure.canRetry;

  pendingStore.markPendingMessageFailed(clientMessageId, {
    ...(isClosed ? ROOM_CLOSED_FAILURE : failure),
    failedAt: new Date().toISOString(),
  });
}

function scheduleResponseTimeout(clientMessageId: string, lastAttemptAt: string) {
  clearResponseTimeout(clientMessageId);

  const timeout = setTimeout(() => {
    responseTimeouts.delete(clientMessageId);

    const pendingMessage =
      useAnonymousChatPendingMessageStore.getState().messagesByClientMessageId[clientMessageId];

    // 이전 전송 시도의 타이머가 새 재전송 상태를 실패로 되돌리는 상황 방지
    if (
      !pendingMessage ||
      pendingMessage.status !== "SENDING" ||
      pendingMessage.lastAttemptAt !== lastAttemptAt
    ) {
      return;
    }

    void checkUnconfirmedMessage(clientMessageId, pendingMessage.roomId, lastAttemptAt);
  }, ANONYMOUS_CHAT_MESSAGE_RESPONSE_TIMEOUT_MS);

  responseTimeouts.set(clientMessageId, timeout);
}

// 저장 확인 응답이 사라졌을 수 있으므로 실패로 바꾸기 전에 최신 메시지에서 저장 여부를 확인함
// 확인하는 동안은 전송 중으로 두고, 그사이 응답이 오거나 다시 보낸 경우에는 결과를 반영하지 않음
async function checkUnconfirmedMessage(
  clientMessageId: string,
  roomId: number,
  lastAttemptAt: string,
) {
  let savedMessage;

  try {
    const { messages } = await getAnonymousChatRoomMessages({ roomId });

    savedMessage = messages.find(
      (message) => message.isMine && message.clientMessageId === clientMessageId,
    );
  } catch {
    savedMessage = undefined;
  }

  const pendingMessage =
    useAnonymousChatPendingMessageStore.getState().messagesByClientMessageId[clientMessageId];

  if (!pendingMessage) return;

  // 저장이 확인되면 확인 중에 끊겨 대기 중이어도 다시 보내지 않도록 확정함
  if (savedMessage) {
    dispatchConfirmedAnonymousChatMessage({
      roomId,
      clientMessageId,
      messageId: savedMessage.messageId,
      content: savedMessage.content,
      sentAt: savedMessage.sentAt,
    });
    return;
  }

  if (pendingMessage.status !== "SENDING" || pendingMessage.lastAttemptAt !== lastAttemptAt) {
    return;
  }

  markMessageFailed(clientMessageId, {
    code: RESPONSE_TIMEOUT_CODE,
    message: RESPONSE_TIMEOUT_MESSAGE,
    canRetry: true,
  });
  sendNextQueuedMessage(roomId);
}

function getRemainingQueueTime(requestedAt: string) {
  return Date.parse(requestedAt) + ANONYMOUS_CHAT_MESSAGE_QUEUE_LIMIT_MS - Date.now();
}

function expireQueuedMessage(clientMessageId: string) {
  const pendingMessage =
    useAnonymousChatPendingMessageStore.getState().messagesByClientMessageId[clientMessageId];

  if (pendingMessage?.status !== "QUEUED") return;

  markMessageFailed(clientMessageId, {
    code: QUEUE_EXPIRED_CODE,
    message: QUEUE_EXPIRED_MESSAGE,
    canRetry: true,
  });
}

// 다시 연결될 때까지 메시지를 보관하고 제한 시간이 지나면 직접 재전송할 수 있는 실패로 바꿈
function queueMessage(clientMessageId: string) {
  const pendingStore = useAnonymousChatPendingMessageStore.getState();
  const pendingMessage = pendingStore.messagesByClientMessageId[clientMessageId];

  if (!pendingMessage) return;

  clearMessageTimeouts(clientMessageId);

  if (isRoomClosed(pendingMessage.roomId)) {
    markMessageFailed(clientMessageId, ROOM_CLOSED_FAILURE);
    return;
  }

  pendingStore.markPendingMessageQueued(clientMessageId);
  queueTimeouts.set(
    clientMessageId,
    setTimeout(
      () => {
        queueTimeouts.delete(clientMessageId);
        expireQueuedMessage(clientMessageId);
      },
      Math.max(0, getRemainingQueueTime(pendingMessage.requestedAt)),
    ),
  );
}

// 응답을 받기 전에 끊긴 메시지는 저장 여부를 알 수 없으므로 실패로 바꾸지 않고 대기시킴
// 같은 clientMessageId로 다시 보내면 서버가 중복 저장하지 않음
function queueUnconfirmedMessages() {
  Object.values(useAnonymousChatPendingMessageStore.getState().messagesByClientMessageId).forEach(
    ({ clientMessageId, status }) => {
      if (status === "SENDING") queueMessage(clientMessageId);
    },
  );
}

// 앞선 메시지의 결과를 확인한 뒤 다음 대기 메시지를 보내 쓴 순서대로 저장되게 함
// 서버가 받은 메시지를 순서대로 처리한다는 보장이 없어 한꺼번에 보내지 않음
function sendNextQueuedMessage(roomId: number) {
  if (
    !drainingRoomIds.has(roomId) ||
    rateLimitTimeouts.has(roomId) ||
    recoveryWaitingRoomIds.has(roomId)
  ) {
    return;
  }

  const { messagesByClientMessageId, clientMessageIdsByRoomId } =
    useAnonymousChatPendingMessageStore.getState();
  const roomMessages = (clientMessageIdsByRoomId[roomId] ?? []).map(
    (clientMessageId) => messagesByClientMessageId[clientMessageId],
  );

  if (roomMessages.some((message) => message?.status === "SENDING")) return;

  const nextMessage = roomMessages.find((message) => message?.status === "QUEUED");

  if (!nextMessage) {
    drainingRoomIds.delete(roomId);
    return;
  }

  publishPendingMessage(nextMessage.clientMessageId);
}

function sendQueuedMessagesOnConnected({ isReconnect }: { isReconnect: boolean }) {
  // 복구 훅은 재연결 때만 조회하므로 첫 연결에서는 기다리지 않음
  if (isReconnect) recoveringRoomIds.forEach((roomId) => recoveryWaitingRoomIds.add(roomId));

  const { messagesByClientMessageId, clientMessageIdsByRoomId } =
    useAnonymousChatPendingMessageStore.getState();

  Object.entries(clientMessageIdsByRoomId).forEach(([roomId, clientMessageIds]) => {
    const hasQueuedMessage = clientMessageIds.some(
      (clientMessageId) => messagesByClientMessageId[clientMessageId]?.status === "QUEUED",
    );

    if (!hasQueuedMessage) return;

    drainingRoomIds.add(Number(roomId));
    sendNextQueuedMessage(Number(roomId));
  });
}

function publishPendingMessage(clientMessageId: string, isRetrying = false) {
  const pendingStore = useAnonymousChatPendingMessageStore.getState();
  const pendingMessage = pendingStore.messagesByClientMessageId[clientMessageId];

  if (!pendingMessage) {
    throw new Error("전송할 익명대화 메시지를 찾을 수 없습니다.");
  }

  const lastAttemptAt = new Date().toISOString();
  pendingStore.markPendingMessageSending(clientMessageId, lastAttemptAt, isRetrying);

  try {
    publishAnonymousChatMessage({
      roomId: pendingMessage.roomId,
      clientMessageId,
      content: pendingMessage.content,
    });
    scheduleResponseTimeout(clientMessageId, lastAttemptAt);
  } catch (error) {
    if (error instanceof AnonymousChatMessagePublishError && error.code === "NOT_CONNECTED") {
      queueMessage(clientMessageId);
      return;
    }

    clearMessageTimeouts(clientMessageId);
    markMessageFailed(clientMessageId, {
      code:
        error instanceof AnonymousChatMessagePublishError ? error.code : "MESSAGE_PUBLISH_FAILED",
      message: error instanceof Error ? error.message : "메시지를 전송하지 못했습니다.",
      canRetry: !(error instanceof AnonymousChatMessagePublishError),
    });
    throw error;
  }
}

export function sendAnonymousChatMessage({ roomId, content }: SendAnonymousChatMessageRequest) {
  const clientMessageId = crypto.randomUUID();
  const sentAt = new Date().toISOString();

  useAnonymousChatPendingMessageStore.getState().addPendingMessage({
    roomId,
    clientMessageId,
    content,
    sentAt,
    lastAttemptAt: sentAt,
  });
  // 앞서 쓴 대기 메시지보다 먼저 저장되지 않도록 대기열 맨 뒤에서 차례를 기다림
  if (drainingRoomIds.has(roomId)) {
    queueMessage(clientMessageId);
    sendNextQueuedMessage(roomId);
  } else {
    publishPendingMessage(clientMessageId);
  }

  return clientMessageId;
}

export function retryAnonymousChatMessage(clientMessageId: string) {
  const pendingMessage =
    useAnonymousChatPendingMessageStore.getState().messagesByClientMessageId[clientMessageId];

  if (!pendingMessage || pendingMessage.status !== "FAILED" || !pendingMessage.failure?.canRetry) {
    throw new Error("다시 전송할 수 없는 익명대화 메시지입니다.");
  }

  const retryAvailableAt =
    Date.parse(pendingMessage.failure.failedAt) +
    (pendingMessage.failure.retryAfterSeconds ?? 0) * 1_000;

  if (Date.now() < retryAvailableAt) {
    throw new Error("메시지 재전송 대기시간이 지나지 않았습니다.");
  }

  publishPendingMessage(clientMessageId, true);
}

export function confirmAnonymousChatMessage(clientMessageId: string) {
  const pendingStore = useAnonymousChatPendingMessageStore.getState();
  const roomId = pendingStore.messagesByClientMessageId[clientMessageId]?.roomId;

  clearMessageTimeouts(clientMessageId);
  pendingStore.removePendingMessage(clientMessageId);

  if (roomId !== undefined) sendNextQueuedMessage(roomId);
}

export function failAnonymousChatMessage({
  clientMessageId,
  code,
  message,
  canRetry,
  retryAfterSeconds,
}: FailAnonymousChatMessageRequest) {
  const pendingRoomId =
    useAnonymousChatPendingMessageStore.getState().messagesByClientMessageId[clientMessageId]
      ?.roomId;

  // 자동 전송은 사용자가 보낸 속도가 아니라 한꺼번에 몰린 전송이므로
  // 요청 제한에 걸리면 실패로 표시하지 않고 안내된 시간 뒤에 같은 메시지부터 이어 보냄
  if (
    code === RATE_LIMIT_CODE &&
    pendingRoomId !== undefined &&
    drainingRoomIds.has(pendingRoomId)
  ) {
    queueMessage(clientMessageId);
    rateLimitTimeouts.set(
      pendingRoomId,
      setTimeout(
        () => {
          rateLimitTimeouts.delete(pendingRoomId);
          sendNextQueuedMessage(pendingRoomId);
        },
        (retryAfterSeconds ?? DEFAULT_RATE_LIMIT_WAIT_SECONDS) * 1_000,
      ),
    );
    return;
  }

  clearMessageTimeouts(clientMessageId);
  markMessageFailed(clientMessageId, { code, message, canRetry, retryAfterSeconds });

  const roomId =
    useAnonymousChatPendingMessageStore.getState().messagesByClientMessageId[clientMessageId]
      ?.roomId;

  if (roomId !== undefined) sendNextQueuedMessage(roomId);
}

// 대화방이 끝나면 아직 보내지 않은 메시지와 재전송할 수 있던 실패 메시지를 정리하고 자동 전송을 멈춤
// 서버 응답을 기다리는 메시지는 종료 직전에 저장됐을 수 있으므로 응답을 계속 기다림
function failMessagesInClosedRoom(roomId: number) {
  const { messagesByClientMessageId, clientMessageIdsByRoomId } =
    useAnonymousChatPendingMessageStore.getState();

  drainingRoomIds.delete(roomId);
  clearTimeout(rateLimitTimeouts.get(roomId));
  rateLimitTimeouts.delete(roomId);

  (clientMessageIdsByRoomId[roomId] ?? []).forEach((clientMessageId) => {
    const message = messagesByClientMessageId[clientMessageId];
    const shouldFail =
      message?.status === "QUEUED" || (message?.status === "FAILED" && message.failure?.canRetry);

    if (!shouldFail) return;

    clearMessageTimeouts(clientMessageId);
    markMessageFailed(clientMessageId, ROOM_CLOSED_FAILURE);
  });
}

// 실시간 종료 이벤트, 대화방 조회·복구 결과, 서버 오류 중 어느 경로로 끝나도 놓치지 않도록
// 대화방 상태가 바뀔 때마다 대기 메시지가 있는 방을 확인함
function failMessagesInClosedRooms() {
  Object.keys(useAnonymousChatPendingMessageStore.getState().clientMessageIdsByRoomId)
    .map(Number)
    .filter(isRoomClosed)
    .forEach(failMessagesInClosedRoom);
}

// 나간 대화방의 메시지는 더 이상 볼 수 없으므로 대기·실패 메시지와 타이머, 자동 전송 상태를 모두 지움
export function discardAnonymousChatRoomMessages(roomId: number) {
  const pendingStore = useAnonymousChatPendingMessageStore.getState();

  drainingRoomIds.delete(roomId);
  clearTimeout(rateLimitTimeouts.get(roomId));
  rateLimitTimeouts.delete(roomId);
  (pendingStore.clientMessageIdsByRoomId[roomId] ?? []).forEach(clearMessageTimeouts);
  pendingStore.removePendingMessagesByRoomId(roomId);
}

// 대화방 화면이 열려 있는 동안 재연결 후 복구가 끝날 때까지 그 방의 자동 전송을 미룸
export function registerAnonymousChatRoomRecovery(roomId: number) {
  recoveringRoomIds.add(roomId);

  return () => {
    recoveringRoomIds.delete(roomId);
    completeAnonymousChatRoomRecovery(roomId);
  };
}

// 복구가 성공했거나 재시도를 모두 실패한 뒤 미뤄 둔 대기 메시지 전송을 시작함
export function completeAnonymousChatRoomRecovery(roomId: number) {
  if (!recoveryWaitingRoomIds.delete(roomId)) return;

  sendNextQueuedMessage(roomId);
}

export function startAnonymousChatMessageDelivery() {
  if (removeSocketListener) return;

  removeSocketListener = addAnonymousChatSocketListener({
    onConnected: sendQueuedMessagesOnConnected,
    onDisconnected: queueUnconfirmedMessages,
  });
  removeRoomStatusListener = useAnonymousChatStore.subscribe((state, previousState) => {
    if (state.roomsById !== previousState.roomsById) failMessagesInClosedRooms();
  });
}

export function stopAnonymousChatMessageDelivery() {
  removeSocketListener?.();
  removeSocketListener = null;
  removeRoomStatusListener?.();
  removeRoomStatusListener = null;
  drainingRoomIds.clear();
  recoveryWaitingRoomIds.clear();
  rateLimitTimeouts.forEach((timeout) => clearTimeout(timeout));
  rateLimitTimeouts.clear();
  [responseTimeouts, queueTimeouts].forEach((timeouts) => {
    timeouts.forEach((timeout) => clearTimeout(timeout));
    timeouts.clear();
  });
  useAnonymousChatPendingMessageStore.getState().reset();
}
