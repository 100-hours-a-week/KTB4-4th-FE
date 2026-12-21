// 익명대화 WebSocket 재연결 시 열린 방의 놓친 메시지를 다시 조회해 스토어에 반영하는 훅
"use client";

import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent } from "react";

import { useToastContext } from "@/contexts/ToastContext";
import {
  getAnonymousChatRoomMessages,
  getAnonymousChatRoomMessagesAfter,
  type AnonymousChatMessage,
  type AnonymousChatRoomMessages,
} from "@/lib/api/anonymousChatRoom";
import { ApiRequestError } from "@/lib/api/client";
import { confirmAnonymousChatMessage } from "@/lib/websocket/anonymousChatMessageDelivery";
import { addAnonymousChatSocketListener } from "@/lib/websocket/anonymousChatSocket";
import { useAnonymousChatPendingMessageStore } from "@/stores/anonymousChatPendingMessageStore";
import { useAnonymousChatStore } from "@/stores/anonymousChatStore";

export type AnonymousChatRecoveredRoomStatus = Pick<
  AnonymousChatRoomMessages,
  "roomStatus" | "endedReason" | "endedAt"
> & {
  // 메시지 목록을 최신 페이지로 교체한 경우에만 이전 메시지 조회 기준을 함께 전달함
  pagination?: Pick<AnonymousChatRoomMessages, "nextCursor" | "hasNext">;
};

const ONBOARDING_REQUIRED_MESSAGE = "온보딩 진행이 필요합니다.";
// 놓친 메시지 이후 조회 최대 페이지 수 (50개 × 10페이지), 넘으면 최신 페이지로 교체함
const MAX_MISSED_MESSAGE_PAGES = 10;
const MAX_RECONNECT_RECOVERY_RETRY_ATTEMPTS = 3;
const RECONNECT_RECOVERY_RETRY_BASE_DELAY_MS = 1_000;
const RECONNECT_RECOVERY_RETRY_MAX_DELAY_MS = 4_000;
const RECONNECT_RECOVERY_FAILED_MESSAGE =
  "연결은 복구됐지만 누락된 메시지를 불러오지 못했어요. 잠시 후 다시 확인해 주세요.";

function getReconnectRecoveryRetryDelay(error: unknown, retryAttempt: number) {
  if (
    !(error instanceof ApiRequestError) ||
    retryAttempt >= MAX_RECONNECT_RECOVERY_RETRY_ATTEMPTS
  ) {
    return null;
  }

  if (error.status === 429) {
    return Math.max(
      0,
      (error.retryAfterSeconds ?? RECONNECT_RECOVERY_RETRY_BASE_DELAY_MS / 1_000) * 1_000,
    );
  }

  if (error.status !== 500 && error.status !== 503) return null;

  return Math.min(
    RECONNECT_RECOVERY_RETRY_BASE_DELAY_MS * 2 ** retryAttempt,
    RECONNECT_RECOVERY_RETRY_MAX_DELAY_MS,
  );
}

// 응답을 받지 못해 전송 대기·실패로 남은 내 메시지가 서버에 저장돼 있으면 대기 목록에서 제거함
function confirmRecoveredOwnMessages(messages: AnonymousChatMessage[]) {
  const { messagesByClientMessageId } = useAnonymousChatPendingMessageStore.getState();

  messages.forEach(({ isMine, clientMessageId }) => {
    if (isMine && clientMessageId && messagesByClientMessageId[clientMessageId]) {
      confirmAnonymousChatMessage(clientMessageId);
    }
  });
}

// 복구한 메시지를 스토어에 반영한 뒤 onRecovered로 최신 방 상태를 알림
export function useAnonymousChatMessageRecovery(
  chatId: number,
  onRecovered: (roomStatus: AnonymousChatRecoveredRoomStatus) => void,
) {
  const router = useRouter();
  const { showToast } = useToastContext();
  const notifyRecovered = useEffectEvent(onRecovered);

  useEffect(() => {
    let requestController: AbortController | null = null;
    let retryTimer: number | null = null;
    let recoveryVersion = 0;

    const clearRecovery = () => {
      requestController?.abort();
      requestController = null;

      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
        retryTimer = null;
      }
    };

    // 재연결 시점의 마지막 수신 ID부터 이어서 조회하며, 재시도 시에도 받은 페이지 이후부터 계속함
    let afterMessageId: number | null = null;
    let recoveredPageCount = 0;

    const getLastStoredMessageId = () =>
      useAnonymousChatStore.getState().messageIdsByRoomId[chatId]?.at(-1) ?? null;

    // 기준 ID가 없거나 놓친 메시지가 상한을 넘으면 최신 페이지로 목록을 교체함
    const replaceWithLatestMessages = async (version: number, signal: AbortSignal) => {
      const { targetName: _targetName, ...messagePage } = await getAnonymousChatRoomMessages({
        roomId: chatId,
        signal,
      });

      if (version !== recoveryVersion) return;

      useAnonymousChatStore.getState().mergeRoomMessages(chatId, messagePage, "reset");
      confirmRecoveredOwnMessages(messagePage.messages);

      notifyRecovered({
        roomStatus: messagePage.roomStatus,
        endedReason: messagePage.endedReason,
        endedAt: messagePage.endedAt,
        pagination: { nextCursor: messagePage.nextCursor, hasNext: messagePage.hasNext },
      });
    };

    const recoverMessages = async (version: number, retryAttempt: number) => {
      const currentRequestController = new AbortController();

      requestController = currentRequestController;

      try {
        if (afterMessageId === null) {
          await replaceWithLatestMessages(version, currentRequestController.signal);
          return;
        }

        while (recoveredPageCount < MAX_MISSED_MESSAGE_PAGES) {
          const page = await getAnonymousChatRoomMessagesAfter({
            roomId: chatId,
            afterMessageId,
            signal: currentRequestController.signal,
          });

          if (version !== recoveryVersion) return;

          recoveredPageCount += 1;
          afterMessageId = page.lastMessageId;

          // append는 기존 페이지 정보(nextCursor·hasNext)를 유지하므로 값은 사용되지 않음
          useAnonymousChatStore
            .getState()
            .mergeRoomMessages(chatId, { ...page, nextCursor: null }, "append");
          confirmRecoveredOwnMessages(page.messages);

          notifyRecovered({
            roomStatus: page.roomStatus,
            endedReason: page.endedReason,
            endedAt: page.endedAt,
          });

          if (!page.hasNext) return;
        }

        await replaceWithLatestMessages(version, currentRequestController.signal);
      } catch (error) {
        if (
          (error instanceof Error && error.name === "AbortError") ||
          version !== recoveryVersion
        ) {
          return;
        }

        if (error instanceof ApiRequestError && error.status === 401) {
          router.replace("/login");
          return;
        }

        if (
          error instanceof ApiRequestError &&
          error.status === 403 &&
          error.message === ONBOARDING_REQUIRED_MESSAGE
        ) {
          router.replace("/onboarding");
          return;
        }

        const retryDelay = getReconnectRecoveryRetryDelay(error, retryAttempt);

        if (retryDelay !== null) {
          retryTimer = window.setTimeout(() => {
            retryTimer = null;
            void recoverMessages(version, retryAttempt + 1);
          }, retryDelay);
          return;
        }

        showToast(RECONNECT_RECOVERY_FAILED_MESSAGE);
      } finally {
        if (requestController === currentRequestController) {
          requestController = null;
        }
      }
    };

    const removeSocketListener = addAnonymousChatSocketListener({
      onConnected: ({ isReconnect }) => {
        if (!isReconnect) return;

        recoveryVersion += 1;
        clearRecovery();
        afterMessageId = getLastStoredMessageId();
        recoveredPageCount = 0;
        void recoverMessages(recoveryVersion, 0);
      },
    });

    return () => {
      removeSocketListener();
      recoveryVersion += 1;
      clearRecovery();
    };
  }, [chatId, router, showToast]);
}
