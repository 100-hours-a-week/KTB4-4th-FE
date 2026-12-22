// 익명대화 메시지의 전송 대기·실패 상태를 clientMessageId 기준으로 관리하는 전역 스토어
"use client";

import { create } from "zustand";

// QUEUED: 연결이 끊겨 보내지 못했거나 결과를 확인하지 못해 다시 연결되기를 기다리는 상태
export type AnonymousChatPendingMessageStatus = "QUEUED" | "SENDING" | "FAILED";

export interface AnonymousChatPendingMessageFailure {
  code: string;
  message: string;
  failedAt: string;
  canRetry: boolean;
  retryAfterSeconds?: number;
}

export interface AnonymousChatPendingMessage {
  roomId: number;
  clientMessageId: string;
  content: string;
  sentAt: string;
  lastAttemptAt: string;
  // 자동 전송 제한 시간을 계산하는 기준으로 처음 보내거나 직접 재전송한 시각
  requestedAt: string;
  status: AnonymousChatPendingMessageStatus;
  isRetrying: boolean;
  failure: AnonymousChatPendingMessageFailure | null;
}

export type NewAnonymousChatPendingMessage = Pick<
  AnonymousChatPendingMessage,
  "roomId" | "clientMessageId" | "content" | "sentAt" | "lastAttemptAt"
>;

interface AnonymousChatPendingMessageState {
  messagesByClientMessageId: Record<string, AnonymousChatPendingMessage>;
  clientMessageIdsByRoomId: Record<number, string[]>;
  addPendingMessage: (message: NewAnonymousChatPendingMessage) => void;
  markPendingMessageQueued: (clientMessageId: string) => void;
  markPendingMessageSending: (
    clientMessageId: string,
    lastAttemptAt: string,
    isRetrying: boolean,
  ) => void;
  markPendingMessageFailed: (
    clientMessageId: string,
    failure: AnonymousChatPendingMessageFailure,
  ) => void;
  removePendingMessage: (clientMessageId: string) => void;
  removePendingMessagesByRoomId: (roomId: number) => void;
  reset: () => void;
}

function createInitialState() {
  return {
    messagesByClientMessageId: {},
    clientMessageIdsByRoomId: {},
  };
}

export const useAnonymousChatPendingMessageStore = create<AnonymousChatPendingMessageState>(
  (set) => ({
    ...createInitialState(),

    addPendingMessage: (message) =>
      set((state) => {
        if (state.messagesByClientMessageId[message.clientMessageId]) {
          return state;
        }

        return {
          messagesByClientMessageId: {
            ...state.messagesByClientMessageId,
            [message.clientMessageId]: {
              ...message,
              requestedAt: message.sentAt,
              status: "SENDING",
              isRetrying: false,
              failure: null,
            },
          },
          clientMessageIdsByRoomId: {
            ...state.clientMessageIdsByRoomId,
            [message.roomId]: [
              ...(state.clientMessageIdsByRoomId[message.roomId] ?? []),
              message.clientMessageId,
            ],
          },
        };
      }),

    markPendingMessageQueued: (clientMessageId) =>
      set((state) => {
        const message = state.messagesByClientMessageId[clientMessageId];

        if (!message) return state;

        return {
          messagesByClientMessageId: {
            ...state.messagesByClientMessageId,
            [clientMessageId]: { ...message, status: "QUEUED", isRetrying: false, failure: null },
          },
        };
      }),

    markPendingMessageSending: (clientMessageId, lastAttemptAt, isRetrying) =>
      set((state) => {
        const message = state.messagesByClientMessageId[clientMessageId];

        if (!message) return state;

        return {
          messagesByClientMessageId: {
            ...state.messagesByClientMessageId,
            [clientMessageId]: {
              ...message,
              lastAttemptAt,
              requestedAt: isRetrying ? lastAttemptAt : message.requestedAt,
              status: "SENDING",
              isRetrying,
              failure: null,
            },
          },
        };
      }),

    markPendingMessageFailed: (clientMessageId, failure) =>
      set((state) => {
        const message = state.messagesByClientMessageId[clientMessageId];

        if (!message) return state;

        return {
          messagesByClientMessageId: {
            ...state.messagesByClientMessageId,
            [clientMessageId]: {
              ...message,
              status: "FAILED",
              isRetrying: false,
              failure,
            },
          },
        };
      }),

    removePendingMessage: (clientMessageId) =>
      set((state) => {
        const message = state.messagesByClientMessageId[clientMessageId];

        if (!message) return state;

        const messagesByClientMessageId = { ...state.messagesByClientMessageId };
        const clientMessageIdsByRoomId = { ...state.clientMessageIdsByRoomId };
        const remainingIds = (clientMessageIdsByRoomId[message.roomId] ?? []).filter(
          (id) => id !== clientMessageId,
        );

        delete messagesByClientMessageId[clientMessageId];

        if (remainingIds.length === 0) {
          delete clientMessageIdsByRoomId[message.roomId];
        } else {
          clientMessageIdsByRoomId[message.roomId] = remainingIds;
        }

        return { messagesByClientMessageId, clientMessageIdsByRoomId };
      }),

    removePendingMessagesByRoomId: (roomId) =>
      set((state) => {
        const clientMessageIds = state.clientMessageIdsByRoomId[roomId];

        if (!clientMessageIds) return state;

        const messagesByClientMessageId = { ...state.messagesByClientMessageId };
        const clientMessageIdsByRoomId = { ...state.clientMessageIdsByRoomId };

        clientMessageIds.forEach((clientMessageId) => {
          delete messagesByClientMessageId[clientMessageId];
        });
        delete clientMessageIdsByRoomId[roomId];

        return { messagesByClientMessageId, clientMessageIdsByRoomId };
      }),

    reset: () => set(createInitialState()),
  }),
);
