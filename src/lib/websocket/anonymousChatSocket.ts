// 익명대화 STOMP 클라이언트의 단일 연결과 프레임 전달 생명주기 관리
"use client";

import { Client, Versions, type IFrame, type IMessage } from "@stomp/stompjs";

import { ApiRequestError, redirectToLogin, refreshAccessToken } from "@/lib/api/client";
import {
  ANONYMOUS_CHAT_HEARTBEAT_MS,
  ANONYMOUS_CHAT_MESSAGE_LENGTH,
  ANONYMOUS_CHAT_SOCKET_PATH,
  ANONYMOUS_CHAT_STOMP_DESTINATIONS,
  parseAnonymousChatStompError,
  type AnonymousChatStompErrorPayload,
} from "@/lib/websocket/anonymousChatProtocol";
import { useAnonymousChatStore } from "@/stores/anonymousChatStore";

const INITIAL_RECONNECT_DELAY_MS = 5_000;
const MAX_RECONNECT_DELAY_MS = 30_000;
// 서버 연결 제한(분당 20회) 안에서 즉시 재연결이 반복되지 않도록 두는 최소 간격
const MIN_IMMEDIATE_RECONNECT_INTERVAL_MS = 5_000;
// 서버 heartbeat(10초)를 두 번 연속 받지 못하면 끊긴 연결로 보는 기준으로 라이브러리 판단 기준과 같음
const STALE_CONNECTION_THRESHOLD_MS = ANONYMOUS_CHAT_HEARTBEAT_MS.incoming * 2;
// 리프레시 토큰도 만료·무효여서 다시 로그인해야 하는 토큰 갱신 실패 상태 코드
const LOGIN_REQUIRED_REFRESH_STATUSES = new Set([401, 403]);
const ONBOARDING_PATH = "/onboarding";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type AnonymousChatMessagePublishErrorCode =
  "NOT_CONNECTED" | "INVALID_ROOM_ID" | "INVALID_CLIENT_MESSAGE_ID" | "INVALID_CONTENT";

export class AnonymousChatMessagePublishError extends Error {
  constructor(
    public readonly code: AnonymousChatMessagePublishErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "AnonymousChatMessagePublishError";
  }
}

export interface AnonymousChatMessagePublishRequest {
  roomId: number;
  clientMessageId: string;
  content: string;
}

type PendingStompError =
  { type: "known"; error: AnonymousChatStompErrorPayload } | { type: "unknown" } | null;

// backoff는 네트워크 복구 시 건너뛸 수 있고 rateLimit은 서버 요청 제한이므로 끝까지 지켜야 하는 대기
type ReconnectWaitType = "backoff" | "rateLimit";

interface PendingReconnect {
  type: ReconnectWaitType;
  timer: ReturnType<typeof setTimeout>;
}

export interface AnonymousChatSocketConnectionEvent {
  isReconnect: boolean;
}

export interface AnonymousChatSocketListener {
  onConnected?: (event: AnonymousChatSocketConnectionEvent) => void;
  onDisconnected?: (event: CloseEvent) => void;
  onMessage?: (message: IMessage) => void;
  onStompError?: (frame: IFrame) => void;
}

let client: Client | null = null;
let hasConnected = false;
let lifecycleVersion = 0;
let shouldMaintainConnection = false;
let pendingStompError: PendingStompError = null;
let reconnectAttempt = 0;
let pendingReconnect: PendingReconnect | null = null;
let isExplicitDeactivationInProgress = false;
let lastImmediateReconnectAt = 0;
let lastServerActivityAt = 0;
let shouldReconnectImmediatelyAfterClose = false;
// 브라우저는 WebSocket 연결 요청이 거절된 이유(401 등)를 알려주지 않으므로
// STOMP 연결 전에 끊긴 시도는 토큰 만료 가능성이 있는 실패로 봄
let hasConnectedInCurrentAttempt = false;
// 서버 장애 중 갱신 요청이 반복되지 않도록 연속 실패마다 토큰 갱신은 한 번만 시도함
let hasRefreshedTokenInFailureStreak = false;
const listeners = new Set<AnonymousChatSocketListener>();

function getBrokerUrl() {
  const configuredBrokerUrl = process.env.NEXT_PUBLIC_ANONYMOUS_CHAT_WS_URL;

  if (configuredBrokerUrl) {
    const brokerUrl = new URL(configuredBrokerUrl);

    if (brokerUrl.protocol !== "ws:" && brokerUrl.protocol !== "wss:") {
      throw new Error("익명대화 WebSocket 주소는 ws 또는 wss 프로토콜이어야 합니다.");
    }

    return brokerUrl.toString();
  }

  const brokerUrl = new URL(ANONYMOUS_CHAT_SOCKET_PATH, window.location.origin);

  brokerUrl.protocol = window.location.protocol === "https:" ? "wss:" : "ws:";

  return brokerUrl.toString();
}

function notifyListeners(notify: (listener: AnonymousChatSocketListener) => void) {
  listeners.forEach((listener) => {
    try {
      notify(listener);
    } catch (error) {
      // 한 리스너의 오류가 다른 화면과 이벤트 처리기의 프레임 수신을 막지 않도록 격리함
      console.error("익명대화 WebSocket 이벤트 처리에 실패했습니다.", error);
    }
  });
}

function clearPendingReconnect() {
  if (!pendingReconnect) return;

  clearTimeout(pendingReconnect.timer);
  pendingReconnect = null;
}

function shouldRefreshTokenBeforeReconnect() {
  return !hasConnectedInCurrentAttempt && !hasRefreshedTokenInFailureStreak;
}

function markServerActivity() {
  lastServerActivityAt = Date.now();
}

function activateClient() {
  const socketClient = getClient();

  if (!shouldMaintainConnection || socketClient.active) return;

  lifecycleVersion += 1;
  hasConnectedInCurrentAttempt = false;
  useAnonymousChatStore
    .getState()
    .setConnectionStatus(hasConnected ? "reconnecting" : "connecting");
  socketClient.activate();
}

function scheduleReconnect(delayMs: number, type: ReconnectWaitType) {
  if (!shouldMaintainConnection) return;

  clearPendingReconnect();
  useAnonymousChatStore.getState().setConnectionStatus("reconnecting");
  pendingReconnect = {
    type,
    timer: setTimeout(() => {
      pendingReconnect = null;
      activateClient();
    }, delayMs),
  };
}

function scheduleBackoffReconnect() {
  const delayMs = Math.min(
    INITIAL_RECONNECT_DELAY_MS * 2 ** reconnectAttempt,
    MAX_RECONNECT_DELAY_MS,
  );

  reconnectAttempt += 1;
  scheduleReconnect(delayMs, "backoff");
}

function handleConnect(socketClient: Client) {
  const isReconnect = hasConnected;

  hasConnected = true;
  hasConnectedInCurrentAttempt = true;
  hasRefreshedTokenInFailureStreak = false;
  pendingStompError = null;
  markServerActivity();
  reconnectAttempt = 0;
  clearPendingReconnect();
  useAnonymousChatStore.getState().setConnectionError(null);
  useAnonymousChatStore.getState().setConnectionStatus("connected");

  socketClient.subscribe(ANONYMOUS_CHAT_STOMP_DESTINATIONS.events, (message) => {
    markServerActivity();
    notifyListeners((listener) => listener.onMessage?.(message));
  });

  notifyListeners((listener) => listener.onConnected?.({ isReconnect }));
}

async function recoverFromStompError(error: AnonymousChatStompErrorPayload) {
  switch (error.code) {
    case "COMMON_UNAUTHORIZED":
      try {
        await refreshAccessToken();
      } catch {
        shouldMaintainConnection = false;
        useAnonymousChatStore.getState().setConnectionStatus("disconnected");
        redirectToLogin();
        return;
      }

      activateClient();
      return;
    case "USER_BLOCKED":
      shouldMaintainConnection = false;
      useAnonymousChatStore.getState().setConnectionStatus("disconnected");
      return;
    case "USER_ONBOARDING_REQUIRED":
      shouldMaintainConnection = false;
      useAnonymousChatStore.getState().setConnectionStatus("disconnected");
      window.location.replace(ONBOARDING_PATH);
      return;
    case "COMMON_TOO_MANY_REQUESTS": {
      const retryAfterSeconds = error.data?.retryAfterSeconds;
      const delayMs =
        retryAfterSeconds === undefined
          ? INITIAL_RECONNECT_DELAY_MS
          : Math.ceil(retryAfterSeconds) * 1_000;

      scheduleReconnect(delayMs, "rateLimit");
      return;
    }
    case "COMMON_INTERNAL_SERVER_ERROR":
      scheduleBackoffReconnect();
  }
}

// 연결 전 실패가 토큰 만료 때문일 수 있으므로 토큰을 갱신한 뒤 바로 다시 연결함
// 서버 장애로 갱신도 실패하면 로그인 화면으로 보내지 않고 기존 재시도를 이어감
async function reconnectAfterTokenRefresh(closedLifecycleVersion: number) {
  hasRefreshedTokenInFailureStreak = true;

  try {
    await refreshAccessToken();
  } catch (error) {
    if (closedLifecycleVersion !== lifecycleVersion || !shouldMaintainConnection) return;

    if (error instanceof ApiRequestError && LOGIN_REQUIRED_REFRESH_STATUSES.has(error.status)) {
      shouldMaintainConnection = false;
      useAnonymousChatStore.getState().setConnectionStatus("disconnected");
      redirectToLogin();
      return;
    }

    scheduleBackoffReconnect();
    return;
  }

  // 갱신을 기다리는 동안 연결이 종료되거나 다른 경로로 새 연결이 시작됐으면 중복 연결하지 않음
  if (closedLifecycleVersion !== lifecycleVersion || !shouldMaintainConnection) return;

  activateClient();
}

async function recoverClosedConnection(socketClient: Client, closedLifecycleVersion: number) {
  const stompError = pendingStompError;
  const shouldReconnectImmediately = shouldReconnectImmediatelyAfterClose;

  pendingStompError = null;
  shouldReconnectImmediatelyAfterClose = false;
  await socketClient.deactivate();

  if (closedLifecycleVersion !== lifecycleVersion) return;

  if (!shouldMaintainConnection) {
    useAnonymousChatStore.getState().setConnectionStatus("disconnected");
    return;
  }

  if (!stompError) {
    if (shouldRefreshTokenBeforeReconnect()) {
      await reconnectAfterTokenRefresh(closedLifecycleVersion);
      return;
    }

    if (shouldReconnectImmediately) {
      activateClient();
      return;
    }

    scheduleBackoffReconnect();
    return;
  }

  if (stompError.type === "unknown") {
    shouldMaintainConnection = false;
    useAnonymousChatStore.getState().setConnectionStatus("disconnected");
    return;
  }

  await recoverFromStompError(stompError.error);
}

function handleStompError(frame: IFrame) {
  const error = parseAnonymousChatStompError(frame.body);

  pendingStompError = error ? { type: "known", error } : { type: "unknown" };

  if (error) {
    useAnonymousChatStore.getState().setConnectionError(error);
  }

  notifyListeners((listener) => listener.onStompError?.(frame));
}

function handleWebSocketClose(socketClient: Client, event: CloseEvent) {
  const closedLifecycleVersion = lifecycleVersion;

  useAnonymousChatStore
    .getState()
    .setConnectionStatus(shouldMaintainConnection ? "reconnecting" : "disconnected");

  notifyListeners((listener) => listener.onDisconnected?.(event));

  // 명시적 종료 중 다시 activate된 경우 라이브러리가 종료 완료 직후 새 연결을 시작함
  if (isExplicitDeactivationInProgress) return;

  void recoverClosedConnection(socketClient, closedLifecycleVersion);
}

function createClient() {
  const socketClient = new Client({
    brokerURL: getBrokerUrl(),
    stompVersions: new Versions([Versions.V1_2]),
    heartbeatIncoming: ANONYMOUS_CHAT_HEARTBEAT_MS.incoming,
    heartbeatOutgoing: ANONYMOUS_CHAT_HEARTBEAT_MS.outgoing,
    reconnectDelay: 0,
    // 끊긴 연결을 닫을 때 종료 응답을 기다리지 않고 바로 버려 재연결 지연을 막음
    discardWebsocketOnCommFailure: true,
    debug: () => undefined,
  });

  socketClient.onConnect = () => handleConnect(socketClient);
  socketClient.onStompError = handleStompError;
  socketClient.onHeartbeatReceived = markServerActivity;
  socketClient.onWebSocketClose = (event) => handleWebSocketClose(socketClient, event);

  return socketClient;
}

function getClient() {
  client ??= createClient();

  return client;
}

export function addAnonymousChatSocketListener(listener: AnonymousChatSocketListener) {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

export function openAnonymousChatSocket() {
  shouldMaintainConnection = true;
  clearPendingReconnect();
  activateClient();
}

// 네트워크 복구·탭 복귀 시 일반 재시도 대기를 건너뛰고 바로 연결함
// 대기 중인 재시도가 backoff일 때만 동작하므로 연결 중, 종료 처리 중, 토큰 갱신 중,
// 서버 요청 제한 대기 중, 연결 중단 상태에서는 아무것도 하지 않음
export function reconnectAnonymousChatSocketNow() {
  if (!shouldMaintainConnection || pendingReconnect?.type !== "backoff") return;

  const now = Date.now();

  // 간격 안의 반복 요청은 기존 backoff 대기를 그대로 유지함
  if (now - lastImmediateReconnectAt < MIN_IMMEDIATE_RECONNECT_INTERVAL_MS) return;

  lastImmediateReconnectAt = now;
  clearPendingReconnect();
  activateClient();
}

// 네트워크 전환·절전 복귀 후 연결된 것처럼 보이지만 실제로는 끊긴 연결을 닫고 바로 새로 연결함
// 네트워크가 바뀐 경우(offline 이후 online)는 마지막 수신 시각과 관계없이 교체함
export function replaceStaleAnonymousChatSocket({
  isNetworkChanged,
}: {
  isNetworkChanged: boolean;
}) {
  const socketClient = client;

  if (!shouldMaintainConnection || !socketClient?.connected) return;

  const now = Date.now();
  const isStale = isNetworkChanged || now - lastServerActivityAt > STALE_CONNECTION_THRESHOLD_MS;

  if (!isStale || now - lastImmediateReconnectAt < MIN_IMMEDIATE_RECONNECT_INTERVAL_MS) return;

  lastImmediateReconnectAt = now;
  shouldReconnectImmediatelyAfterClose = true;
  socketClient.forceDisconnect();
}

export function publishAnonymousChatMessage({
  roomId,
  clientMessageId,
  content,
}: AnonymousChatMessagePublishRequest) {
  if (!Number.isSafeInteger(roomId) || roomId <= 0) {
    throw new AnonymousChatMessagePublishError(
      "INVALID_ROOM_ID",
      "유효한 익명대화방에서 메시지를 보내 주세요.",
    );
  }

  if (!UUID_PATTERN.test(clientMessageId)) {
    throw new AnonymousChatMessagePublishError(
      "INVALID_CLIENT_MESSAGE_ID",
      "메시지 식별자 형식이 올바르지 않습니다.",
    );
  }

  if (
    content.length < ANONYMOUS_CHAT_MESSAGE_LENGTH.min ||
    content.length > ANONYMOUS_CHAT_MESSAGE_LENGTH.max ||
    content.trim().length === 0
  ) {
    throw new AnonymousChatMessagePublishError(
      "INVALID_CONTENT",
      `메시지는 ${ANONYMOUS_CHAT_MESSAGE_LENGTH.min}자 이상 ${ANONYMOUS_CHAT_MESSAGE_LENGTH.max}자 이하로 입력해 주세요.`,
    );
  }

  const socketClient = getClient();

  if (!socketClient.connected) {
    throw new AnonymousChatMessagePublishError(
      "NOT_CONNECTED",
      "익명대화 연결을 확인한 뒤 다시 시도해 주세요.",
    );
  }

  socketClient.publish({
    destination: ANONYMOUS_CHAT_STOMP_DESTINATIONS.messages(roomId),
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ clientMessageId, content }),
  });
}

// 입력 중 상태는 실패해도 화면에 영향이 없어야 하므로 연결이 없거나 방 번호가 잘못되면 조용히 무시함
export function publishAnonymousChatTyping(roomId: number, isTyping: boolean) {
  if (!Number.isSafeInteger(roomId) || roomId <= 0) return;

  const socketClient = client;

  if (!socketClient?.connected) return;

  socketClient.publish({
    destination: ANONYMOUS_CHAT_STOMP_DESTINATIONS.typing(roomId),
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ isTyping }),
  });
}

export async function closeAnonymousChatSocket() {
  const closeVersion = ++lifecycleVersion;
  const socketClient = client;

  shouldMaintainConnection = false;
  pendingStompError = null;
  shouldReconnectImmediatelyAfterClose = false;
  hasConnectedInCurrentAttempt = false;
  hasRefreshedTokenInFailureStreak = false;
  reconnectAttempt = 0;
  clearPendingReconnect();

  if (socketClient) {
    isExplicitDeactivationInProgress = true;
    await socketClient.deactivate();
  }

  // React 개발 모드의 재마운트처럼 종료 중 새 연결 요청이 들어오면 새 생명주기를 유지함
  if (closeVersion !== lifecycleVersion) {
    isExplicitDeactivationInProgress = false;
    return;
  }

  isExplicitDeactivationInProgress = false;
  hasConnected = false;
  listeners.clear();
  useAnonymousChatStore.getState().setConnectionError(null);
  useAnonymousChatStore.getState().setConnectionStatus("disconnected");
}
