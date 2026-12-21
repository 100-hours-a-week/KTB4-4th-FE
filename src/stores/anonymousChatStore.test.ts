// 익명대화 스토어의 메시지 병합 동작 검증
import { beforeEach, describe, expect, it } from "vitest";

import type { AnonymousChatMessage, AnonymousChatRoomMessages } from "@/lib/api/anonymousChatRoom";
import { useAnonymousChatStore } from "@/stores/anonymousChatStore";

const ROOM_ID = 1;

function createMessage(messageId: number): AnonymousChatMessage {
  return {
    messageId,
    content: `메시지 ${messageId}`,
    isMine: false,
    unreadCount: 0,
    sentAt: "2026-12-21T00:00:00+09:00",
  };
}

function createPage(messageIds: number[]): AnonymousChatRoomMessages {
  return {
    roomStatus: "ACTIVE",
    endedReason: null,
    endedAt: null,
    messages: messageIds.map(createMessage),
    nextCursor: null,
    hasNext: false,
  };
}

function getMessageIds() {
  return useAnonymousChatStore.getState().messageIdsByRoomId[ROOM_ID];
}

describe("mergeRoomMessages append", () => {
  beforeEach(() => {
    useAnonymousChatStore.getState().reset();
  });

  it("실시간 메시지가 먼저 도착해도 복구한 메시지를 messageId 순서로 정렬함", () => {
    const store = useAnonymousChatStore.getState();

    store.mergeRoomMessages(ROOM_ID, createPage([9, 10]));
    store.applyRealtimeMessage({ ...createMessage(50), roomId: ROOM_ID });
    store.mergeRoomMessages(ROOM_ID, createPage([11, 12]), "append");

    expect(getMessageIds()).toEqual([9, 10, 11, 12, 50]);
  });

  it("실시간으로 받은 메시지가 복구 결과에 다시 있어도 한 번만 저장함", () => {
    const store = useAnonymousChatStore.getState();

    store.mergeRoomMessages(ROOM_ID, createPage([10]));
    store.applyRealtimeMessage({ ...createMessage(12), roomId: ROOM_ID });
    store.mergeRoomMessages(ROOM_ID, createPage([11, 12]), "append");

    expect(getMessageIds()).toEqual([10, 11, 12]);
  });
});
