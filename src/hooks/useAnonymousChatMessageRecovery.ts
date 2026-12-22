// 익명대화 WebSocket 재연결 시 열린 방의 놓친 메시지를 다시 조회해 스토어에 반영하고
// 자동 재시도까지 실패하면 직접 다시 시도할 수 있도록 실패 상태를 알려주는 훅
"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";

import {
  getAnonymousChatRoomMessages,
  getAnonymousChatRoomMessagesAfter,
  type AnonymousChatMessage,
  type AnonymousChatRoomMessages,
} from "@/lib/api/anonymousChatRoom";
import { ApiRequestError } from "@/lib/api/client";
import {
  completeAnonymousChatRoomRecovery,
  confirmAnonymousChatMessage,
  registerAnonymousChatRoomRecovery,
} from "@/lib/websocket/anonymousChatMessageDelivery";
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
  const notifyRecovered = useEffectEvent(onRecovered);
  const [hasRecoveryFailed, setHasRecoveryFailed] = useState(false);
  // 효과 안에서 만든 복구 시작 함수를 버튼에서 호출하기 위해 보관함
  const startRecoveryRef = useRef<(() => void) | null>(null);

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

    // 이번 재연결에서 받은 페이지 수, 조회 기준 ID는 복구가 끝날 때까지 스토어에 유지함
    let recoveredPageCount = 0;

    const getRecoveryAfterMessageId = () =>
      useAnonymousChatStore.getState().recoveryAfterMessageIdByRoomId[chatId];

    // 기준 ID가 없거나 놓친 메시지가 상한을 넘으면 최신 페이지로 목록을 교체함
    const replaceWithLatestMessages = async (version: number, signal: AbortSignal) => {
      const { targetName: _targetName, ...messagePage } = await getAnonymousChatRoomMessages({
        roomId: chatId,
        signal,
      });

      if (version !== recoveryVersion) return;

      const store = useAnonymousChatStore.getState();

      store.mergeRoomMessages(chatId, messagePage, "reset");
      store.finishRoomRecovery(chatId);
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
        while (recoveredPageCount < MAX_MISSED_MESSAGE_PAGES) {
          const afterMessageId = getRecoveryAfterMessageId();

          // 기준이 지워졌으면 다른 곳에서 이미 최신 목록으로 교체해 복구할 구간이 없음
          if (afterMessageId === undefined) return;
          // 저장된 메시지 없이 시작한 복구는 이어서 조회할 기준이 없으므로 최신 페이지로 교체함
          if (afterMessageId === null) break;

          const page = await getAnonymousChatRoomMessagesAfter({
            roomId: chatId,
            afterMessageId,
            signal: currentRequestController.signal,
          });

          if (version !== recoveryVersion) return;
          // 응답을 기다리는 동안 방 목록을 새로 불러오기 시작했으면 이전 구간의 메시지를 섞지 않음
          if (getRecoveryAfterMessageId() !== afterMessageId) return;

          recoveredPageCount += 1;

          const store = useAnonymousChatStore.getState();

          // append는 기존 페이지 정보(nextCursor·hasNext)를 유지하므로 값은 사용되지 않음
          store.mergeRoomMessages(chatId, { ...page, nextCursor: null }, "append");

          if (page.hasNext) {
            store.advanceRoomRecovery(chatId, page.lastMessageId);
          } else {
            store.finishRoomRecovery(chatId);
          }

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

        setHasRecoveryFailed(true);
      } finally {
        if (requestController === currentRequestController) {
          requestController = null;
        }

        // 새 재연결이 시작됐거나 재시도를 기다리는 중이면 아직 복구가 끝나지 않음
        if (version === recoveryVersion && retryTimer === null) {
          completeAnonymousChatRoomRecovery(chatId);
        }
      }
    };

    const unregisterRecovery = registerAnonymousChatRoomRecovery(chatId);
    // 재연결과 직접 다시 시도 모두 처음 실패한 기준부터 다시 조회함
    const startRecovery = () => {
      recoveryVersion += 1;
      clearRecovery();
      setHasRecoveryFailed(false);
      useAnonymousChatStore.getState().startRoomRecovery(chatId);
      recoveredPageCount = 0;
      void recoverMessages(recoveryVersion, 0);
    };

    startRecoveryRef.current = startRecovery;

    const removeSocketListener = addAnonymousChatSocketListener({
      onConnected: ({ isReconnect }) => {
        if (!isReconnect) return;

        startRecovery();
      },
    });

    return () => {
      startRecoveryRef.current = null;
      unregisterRecovery();
      removeSocketListener();
      recoveryVersion += 1;
      clearRecovery();
    };
  }, [chatId, router]);

  const retryRecovery = useCallback(() => {
    startRecoveryRef.current?.();
  }, []);

  return { hasRecoveryFailed, retryRecovery };
}
