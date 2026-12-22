// 익명대화 입력창 위에 연결 끊김·재연결 포기·놓친 메시지 복구 실패 상태를 안내하는 컴포넌트
"use client";

import { useEffect, useState } from "react";

import { openAnonymousChatSocket } from "@/lib/websocket/anonymousChatSocket";
import { useAnonymousChatStore } from "@/stores/anonymousChatStore";

type AnonymousChatStatusNoticeProps = {
  hasRecoveryFailed: boolean;
  onRetryRecovery: () => void;
};

type NoticeConnectionStatus = "reconnecting" | "disconnected";

// 탭 전환처럼 잠깐 끊겼다 바로 다시 연결될 때 안내가 깜빡이지 않도록 기다리는 시간
const CONNECTION_NOTICE_DELAY_MS = 2_000;
// 다시 연결해도 서버가 계속 거절하는 끊김 사유
const NON_RECONNECTABLE_ERROR_CODES = new Set(["USER_BLOCKED"]);

function isNoticeConnectionStatus(status: string): status is NoticeConnectionStatus {
  return status === "reconnecting" || status === "disconnected";
}

function NoticeAction({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="shrink-0 text-caption text-foreground underline underline-offset-2"
    >
      {label}
    </button>
  );
}

function SpinnerIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="h-3.5 w-3.5 shrink-0 animate-spin text-foreground-secondary"
      fill="none"
    >
      <circle
        cx="12"
        cy="12"
        r="9"
        stroke="currentColor"
        strokeWidth="2.5"
        className="opacity-25"
      />
      <path
        d="M21 12a9 9 0 0 0-9-9"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function AlertIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="h-3.5 w-3.5 shrink-0 text-danger"
      fill="none"
    >
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2" />
      <path d="M12 7.5v5.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <circle cx="12" cy="16.5" r="1.1" fill="currentColor" />
    </svg>
  );
}

export default function AnonymousChatStatusNotice({
  hasRecoveryFailed,
  onRetryRecovery,
}: AnonymousChatStatusNoticeProps) {
  const connectionStatus = useAnonymousChatStore((state) => state.connectionStatus);
  const connectionErrorCode = useAnonymousChatStore((state) => state.connectionError?.code);
  const [delayedConnectionStatus, setDelayedConnectionStatus] =
    useState<NoticeConnectionStatus | null>(null);

  useEffect(() => {
    if (!isNoticeConnectionStatus(connectionStatus)) return;

    const timer = window.setTimeout(
      () => setDelayedConnectionStatus(connectionStatus),
      CONNECTION_NOTICE_DELAY_MS,
    );

    return () => {
      window.clearTimeout(timer);
      setDelayedConnectionStatus(null);
    };
  }, [connectionStatus]);

  if (delayedConnectionStatus === "disconnected") {
    const canReconnect =
      !connectionErrorCode || !NON_RECONNECTABLE_ERROR_CODES.has(connectionErrorCode);

    return (
      <div
        role="status"
        className="mb-2 flex items-center gap-1.5 rounded-lg bg-danger-subtle px-2.5 py-2"
      >
        <AlertIcon />
        <p className="min-w-0 flex-1 text-caption text-foreground">연결이 끊겼어요.</p>
        {canReconnect && <NoticeAction label="다시 연결" onClick={openAnonymousChatSocket} />}
      </div>
    );
  }

  if (delayedConnectionStatus === "reconnecting") {
    return (
      <div
        role="status"
        className="mb-2 flex items-center gap-1.5 rounded-lg bg-background-subtle px-2.5 py-2"
      >
        <SpinnerIcon />
        <p className="min-w-0 flex-1 text-caption text-foreground-secondary">
          연결이 끊겨 다시 연결하는 중이에요. 보낸 메시지는 연결되면 전송돼요.
        </p>
      </div>
    );
  }

  if (hasRecoveryFailed) {
    return (
      <div
        role="status"
        className="mb-2 flex items-center gap-1.5 rounded-lg bg-danger-subtle px-2.5 py-2"
      >
        <AlertIcon />
        <p className="min-w-0 flex-1 text-caption text-foreground">
          누락된 메시지를 불러오지 못했어요.
        </p>
        <NoticeAction label="다시 불러오기" onClick={onRetryRecovery} />
      </div>
    );
  }

  return null;
}
