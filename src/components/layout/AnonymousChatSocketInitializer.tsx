// 로그인된 보호 화면에서 익명대화 이벤트 분배와 WebSocket 연결 생명주기를 시작하고
// 네트워크 복구·탭 복귀 시 즉시 재연결을 요청하는 컴포넌트
"use client";

import { useEffect } from "react";

import { syncAnonymousChatUnreadState } from "@/lib/anonymousChatUnreadSync";
import {
  startAnonymousChatEventDispatch,
  stopAnonymousChatEventDispatch,
} from "@/lib/websocket/anonymousChatEvents";
import {
  startAnonymousChatMessageDelivery,
  stopAnonymousChatMessageDelivery,
} from "@/lib/websocket/anonymousChatMessageDelivery";
import {
  closeAnonymousChatSocket,
  openAnonymousChatSocket,
  reconnectAnonymousChatSocketNow,
  replaceStaleAnonymousChatSocket,
} from "@/lib/websocket/anonymousChatSocket";

// 연결이 살아 있으면 끊긴 연결인지 확인해 교체하고, 재시도 대기 중이면 대기를 건너뜀
// 두 함수는 서로 다른 연결 상태에서만 동작하므로 함께 호출해도 연결 시도는 한 번만 일어남
function requestImmediateReconnect(isNetworkChanged: boolean) {
  replaceStaleAnonymousChatSocket({ isNetworkChanged });
  reconnectAnonymousChatSocketNow();
}

function handleOnline() {
  // online 이벤트는 네트워크가 끊겼다가 돌아올 때 발생하므로 기존 연결을 신뢰하지 않음
  requestImmediateReconnect(true);
}

function handleVisibilityChange() {
  if (document.visibilityState !== "visible") return;

  requestImmediateReconnect(false);
}

export default function AnonymousChatSocketInitializer() {
  useEffect(() => {
    const requestController = new AbortController();

    startAnonymousChatEventDispatch();
    startAnonymousChatMessageDelivery();
    openAnonymousChatSocket();
    window.addEventListener("online", handleOnline);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    void syncAnonymousChatUnreadState(requestController.signal).catch((error) => {
      if (error instanceof Error && error.name === "AbortError") return;

      // 연결은 유지해 이후 실시간 unread를 반영하고 초기 동기화 실패만 기록함
      console.error("익명대화 읽지 않은 메시지 상태를 초기화하지 못했습니다.", error);
    });

    return () => {
      window.removeEventListener("online", handleOnline);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      requestController.abort();
      stopAnonymousChatEventDispatch();
      stopAnonymousChatMessageDelivery();
      void closeAnonymousChatSocket();
    };
  }, []);

  return null;
}
