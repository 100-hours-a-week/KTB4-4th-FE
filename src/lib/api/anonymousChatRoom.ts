// 익명 채팅방 정보·메시지 조회와 메시지 전송 요청 및 응답 타입
"use client";

import type { AnonymousChatType } from "@/lib/api/anonymousChats";
import { ApiRequestError, apiFetch } from "@/lib/api/client";
import { API_ENDPOINTS } from "@/lib/api/endpoints";
import { sendMockAnonymousChatMessage } from "@/mocks/anonymousChatRoom";
import type { AnonymousChatProfile } from "@/types/anonymousChatProfile";

export interface AnonymousChatRoomProduct {
  productId: number;
  name: string;
  price: number;
  imageUrl: string | null;
  category: string;
}

export interface AnonymousChatMessage {
  messageId: number;
  clientMessageId?: string;
  content: string;
  isMine: boolean;
  unreadCount: number;
  sentAt: string;
}

export type AnonymousChatRoomStatus = "ACTIVE" | "ENDED" | "EXPIRED";
export type AnonymousChatRoomEndedReason = "ME_LEFT" | "PARTNER_LEFT" | "USER_BLOCKED";
export type AnonymousChatPartnerStatus = "JOINED" | "LEFT";

// 종료되거나 만료된 대화방을 더 이상 메시지를 보낼 수 없는 상태로 판단함
export function isAnonymousChatRoomClosed(status: AnonymousChatRoomStatus | undefined) {
  return status === "ENDED" || status === "EXPIRED";
}

interface AnonymousChatRoomInfoBase {
  roomId: number;
  counterpartName: string | null;
  counterpartProfile: AnonymousChatProfile;
  partnerStatus: AnonymousChatPartnerStatus;
  product: AnonymousChatRoomProduct;
}

export type AnonymousChatRoomInfo = AnonymousChatRoomInfoBase &
  (
    | {
        type: Extract<AnonymousChatType, "SENT">;
        targetUserId: number;
      }
    | {
        type: Extract<AnonymousChatType, "RECEIVED">;
        targetUserId: null;
      }
  );

export interface AnonymousChatRoomMessages {
  roomStatus: AnonymousChatRoomStatus;
  endedReason: AnonymousChatRoomEndedReason | null;
  endedAt: string | null;
  messages: AnonymousChatMessage[];
  nextCursor: string | null;
  hasNext: boolean;
}

export type AnonymousChatRoom = AnonymousChatRoomInfo & AnonymousChatRoomMessages;

interface AnonymousChatRoomInfoResponseBase {
  roomId: number;
  targetName: string | null;
  targetProfile: AnonymousChatProfile;
  partnerStatus: AnonymousChatPartnerStatus;
  product: AnonymousChatRoomProduct;
}

interface AnonymousChatRoomInfoResponse {
  message: string;
  data: AnonymousChatRoomInfoResponseBase &
    ({ askedByMe: true; targetUserId: number } | { askedByMe: false; targetUserId: null });
}

interface AnonymousChatRoomErrorResponse {
  message?: string;
  data?: {
    retryAfterSeconds?: number;
  } | null;
}

interface AnonymousChatMessageResponseItem {
  messageId: number;
  // 내가 보낸 메시지에만 값이 있고 상대 메시지는 null
  clientMessageId?: string | null;
  sender: "ME" | "OTHER";
  content: string;
  unreadCount: number;
  sentAt: string;
}

interface AnonymousChatRoomMessagesResponse {
  message: string;
  data: {
    targetName: string | null;
    roomStatus: AnonymousChatRoomStatus;
    endedReason: AnonymousChatRoomEndedReason | null;
    endedAt: string | null;
    items: AnonymousChatMessageResponseItem[];
  };
  nextCursor: string | null;
  hasNext: boolean;
}

interface GetAnonymousChatRoomInfoParams {
  roomId: number;
  signal?: AbortSignal;
}

interface GetAnonymousChatRoomMessagesParams {
  roomId: number;
  cursor?: string;
  size?: number;
  signal?: AbortSignal;
}

interface GetAnonymousChatRoomMessagesAfterParams {
  roomId: number;
  afterMessageId: number;
  size?: number;
  signal?: AbortSignal;
}

export interface AnonymousChatRoomMessagesAfter {
  roomStatus: AnonymousChatRoomStatus;
  endedReason: AnonymousChatRoomEndedReason | null;
  endedAt: string | null;
  // 오래된 순(과거 → 최신)
  messages: AnonymousChatMessage[];
  hasNext: boolean;
  // 다음 페이지 요청에 쓸 기준 ID, 받은 메시지가 없으면 요청한 afterMessageId
  lastMessageId: number;
}

interface MarkAnonymousChatMessagesReadParams {
  roomId: number;
  lastReadMessageId: number;
  signal?: AbortSignal;
}

const ANONYMOUS_CHAT_ROOM_ERROR_MESSAGES: Partial<Record<number, string>> = {
  400: "요청 형식이 올바르지 않습니다.",
  401: "로그인이 필요합니다.",
  403: "이용이 제한된 계정입니다.",
  404: "사용자 정보를 찾을 수 없습니다.",
  422: "입력 값이 유효하지 않습니다. 입력한 내용을 확인해 주세요.",
  429: "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.",
  500: "요청을 처리하지 못했습니다.",
  503: "일시적으로 서비스를 이용할 수 없습니다.",
};

const DEFAULT_MESSAGE_PAGE_SIZE = 20;
const MIN_MESSAGE_PAGE_SIZE = 1;
const MAX_MESSAGE_PAGE_SIZE = 50;

function getRetryAfterSeconds(
  response: Response,
  errorResponse: AnonymousChatRoomErrorResponse | null,
) {
  const responseBodySeconds = errorResponse?.data?.retryAfterSeconds;

  if (typeof responseBodySeconds === "number" && Number.isFinite(responseBodySeconds)) {
    return Math.max(0, Math.ceil(responseBodySeconds));
  }

  const retryAfterHeader = response.headers.get("Retry-After");
  const retryAfterSeconds = retryAfterHeader ? Number(retryAfterHeader) : Number.NaN;

  return Number.isFinite(retryAfterSeconds) ? Math.max(0, Math.ceil(retryAfterSeconds)) : undefined;
}

export async function getAnonymousChatRoomInfo({
  roomId,
  signal,
}: GetAnonymousChatRoomInfoParams): Promise<AnonymousChatRoomInfo> {
  if (!Number.isSafeInteger(roomId) || roomId <= 0) {
    throw new ApiRequestError(ANONYMOUS_CHAT_ROOM_ERROR_MESSAGES[400] as string, 400);
  }

  const response = await apiFetch(API_ENDPOINTS.anonymousChats.room(roomId), {
    method: "GET",
    cache: "no-store",
    signal,
  });

  if (!response.ok) {
    const errorResponse = (await response
      .json()
      .catch(() => null)) as AnonymousChatRoomErrorResponse | null;

    throw new ApiRequestError(
      errorResponse?.message ??
        ANONYMOUS_CHAT_ROOM_ERROR_MESSAGES[response.status] ??
        "익명대화방 정보를 불러오지 못했습니다.",
      response.status,
      getRetryAfterSeconds(response, errorResponse),
    );
  }

  const { data } = (await response.json()) as AnonymousChatRoomInfoResponse;

  if (data.askedByMe) {
    if (!Number.isSafeInteger(data.targetUserId) || data.targetUserId <= 0) {
      throw new ApiRequestError("대화방 상품 정보를 불러오지 못했습니다.", 500);
    }

    return {
      roomId: data.roomId,
      type: "SENT",
      targetUserId: data.targetUserId,
      counterpartName: data.targetName,
      counterpartProfile: data.targetProfile,
      partnerStatus: data.partnerStatus,
      product: data.product,
    };
  }

  if (data.targetUserId !== null) {
    throw new ApiRequestError("대화방 상품 정보를 불러오지 못했습니다.", 500);
  }

  return {
    roomId: data.roomId,
    type: "RECEIVED",
    targetUserId: null,
    counterpartName: data.targetName,
    counterpartProfile: data.targetProfile,
    partnerStatus: data.partnerStatus,
    product: data.product,
  };
}

// 서버 메시지 항목을 화면용 메시지로 변환하며 clientMessageId가 없으면 생략함
function toAnonymousChatMessage(message: AnonymousChatMessageResponseItem): AnonymousChatMessage {
  return {
    messageId: message.messageId,
    ...(message.clientMessageId ? { clientMessageId: message.clientMessageId } : {}),
    content: message.content,
    isMine: message.sender === "ME",
    unreadCount: message.unreadCount,
    sentAt: message.sentAt,
  };
}

// 메시지 조회 공통 요청: 입력값 검사, 요청, 에러 변환 후 서버 응답 반환
async function requestAnonymousChatRoomMessages({
  roomId,
  size,
  searchParams,
  signal,
}: {
  roomId: number;
  size: number;
  searchParams: URLSearchParams;
  signal?: AbortSignal;
}): Promise<AnonymousChatRoomMessagesResponse> {
  if (!Number.isSafeInteger(roomId) || roomId <= 0) {
    throw new ApiRequestError(ANONYMOUS_CHAT_ROOM_ERROR_MESSAGES[400] as string, 400);
  }

  if (!Number.isInteger(size) || size < MIN_MESSAGE_PAGE_SIZE || size > MAX_MESSAGE_PAGE_SIZE) {
    throw new ApiRequestError(ANONYMOUS_CHAT_ROOM_ERROR_MESSAGES[422] as string, 422);
  }

  searchParams.set("size", String(size));

  const response = await apiFetch(
    `${API_ENDPOINTS.anonymousChats.messages(roomId)}?${searchParams.toString()}`,
    {
      method: "GET",
      cache: "no-store",
      signal,
    },
  );

  if (!response.ok) {
    const errorResponse = (await response
      .json()
      .catch(() => null)) as AnonymousChatRoomErrorResponse | null;

    throw new ApiRequestError(
      errorResponse?.message ??
        ANONYMOUS_CHAT_ROOM_ERROR_MESSAGES[response.status] ??
        "익명대화 메시지를 불러오지 못했습니다.",
      response.status,
      getRetryAfterSeconds(response, errorResponse),
    );
  }

  return (await response.json()) as AnonymousChatRoomMessagesResponse;
}

export async function getAnonymousChatRoomMessages({
  roomId,
  cursor,
  size = DEFAULT_MESSAGE_PAGE_SIZE,
  signal,
}: GetAnonymousChatRoomMessagesParams): Promise<
  AnonymousChatRoomMessages & { targetName: string | null }
> {
  const searchParams = new URLSearchParams();

  if (cursor) {
    searchParams.set("cursor", cursor);
  }

  const { data, nextCursor, hasNext } = await requestAnonymousChatRoomMessages({
    roomId,
    size,
    searchParams,
    signal,
  });

  return {
    targetName: data.targetName,
    roomStatus: data.roomStatus,
    endedReason: data.endedReason,
    endedAt: data.endedAt,
    // 서버는 최신순으로 반환하고 화면은 과거에서 최신 방향으로 표시함
    messages: data.items.map(toAnonymousChatMessage).reverse(),
    nextCursor,
    hasNext,
  };
}

// 지정한 메시지 이후의 메시지를 오래된 순으로 한 페이지 조회함 (재연결 후 놓친 메시지 복구용)
export async function getAnonymousChatRoomMessagesAfter({
  roomId,
  afterMessageId,
  size = MAX_MESSAGE_PAGE_SIZE,
  signal,
}: GetAnonymousChatRoomMessagesAfterParams): Promise<AnonymousChatRoomMessagesAfter> {
  if (!Number.isSafeInteger(afterMessageId) || afterMessageId <= 0) {
    throw new ApiRequestError(ANONYMOUS_CHAT_ROOM_ERROR_MESSAGES[422] as string, 422);
  }

  const searchParams = new URLSearchParams({ afterMessageId: String(afterMessageId) });

  const { data, hasNext } = await requestAnonymousChatRoomMessages({
    roomId,
    size,
    searchParams,
    signal,
  });

  // 서버가 이미 오래된 순으로 반환하므로 뒤집지 않음
  const messages = data.items.map(toAnonymousChatMessage);

  return {
    roomStatus: data.roomStatus,
    endedReason: data.endedReason,
    endedAt: data.endedAt,
    messages,
    hasNext,
    lastMessageId: messages.at(-1)?.messageId ?? afterMessageId,
  };
}

export async function markAnonymousChatMessagesRead({
  roomId,
  lastReadMessageId,
  signal,
}: MarkAnonymousChatMessagesReadParams): Promise<void> {
  if (!Number.isSafeInteger(roomId) || roomId <= 0) {
    throw new ApiRequestError(ANONYMOUS_CHAT_ROOM_ERROR_MESSAGES[400] as string, 400);
  }

  if (!Number.isSafeInteger(lastReadMessageId) || lastReadMessageId <= 0) {
    throw new ApiRequestError(ANONYMOUS_CHAT_ROOM_ERROR_MESSAGES[422] as string, 422);
  }

  const response = await apiFetch(API_ENDPOINTS.anonymousChats.read(roomId), {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ lastReadMessageId }),
    cache: "no-store",
    signal,
  });

  if (response.status === 204) {
    return;
  }

  const errorResponse = (await response
    .json()
    .catch(() => null)) as AnonymousChatRoomErrorResponse | null;

  throw new ApiRequestError(
    errorResponse?.message ??
      ANONYMOUS_CHAT_ROOM_ERROR_MESSAGES[response.status] ??
      "익명대화 메시지 읽음 상태를 저장하지 못했습니다.",
    response.status,
    getRetryAfterSeconds(response, errorResponse),
  );
}

// TODO: 익명 채팅 메시지 전송 API 연동 후 서버에 저장된 메시지 반환
export async function sendAnonymousChatMessage(
  roomId: number,
  content: string,
): Promise<AnonymousChatMessage> {
  return sendMockAnonymousChatMessage(roomId, content);
}
