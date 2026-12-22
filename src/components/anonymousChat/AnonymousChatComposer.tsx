// 익명대화 메시지 입력과 WebSocket 전송, 입력창 위 연결·복구 상태 안내를 담당하는 입력창 컴포넌트
"use client";

import { useState } from "react";

import AnonymousChatStatusNotice from "@/components/anonymousChat/AnonymousChatStatusNotice";
import ChatComposer from "@/components/chat/ChatComposer";
import { useAnonymousChatTypingSender } from "@/hooks/useAnonymousChatTypingSender";
import { sendAnonymousChatMessage } from "@/lib/websocket/anonymousChatMessageDelivery";

type AnonymousChatComposerProps = {
  chatId: number;
  isDisabled?: boolean;
  hasRecoveryFailed?: boolean;
  onRetryRecovery?: () => void;
};

export default function AnonymousChatComposer({
  chatId,
  isDisabled = false,
  hasRecoveryFailed = false,
  onRetryRecovery = () => {},
}: AnonymousChatComposerProps) {
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const { handleDraftChange, handleMessageSent } = useAnonymousChatTypingSender(chatId, isDisabled);

  const handleSend = async (content: string) => {
    setErrorMessage(null);
    handleMessageSent();

    try {
      sendAnonymousChatMessage({ roomId: chatId, content });
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "메시지를 보내지 못했어요. 잠시 후 다시 시도해 주세요.",
      );
    }
  };

  return (
    <div className="shrink-0 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      {/* 종료된 대화방은 더 보낼 메시지가 없으므로 연결 상태를 안내하지 않음 */}
      {!isDisabled && (
        <AnonymousChatStatusNotice
          hasRecoveryFailed={hasRecoveryFailed}
          onRetryRecovery={onRetryRecovery}
        />
      )}
      {errorMessage && (
        <p role="alert" className="mb-2 text-caption text-danger">
          {errorMessage}
        </p>
      )}
      <ChatComposer
        onSend={handleSend}
        isDisabled={isDisabled}
        placeholder={isDisabled ? "종료된 대화입니다" : "메시지 입력"}
        variant="anonymous"
        trimBeforeSend={false}
        onDraftChange={handleDraftChange}
      />
    </div>
  );
}
