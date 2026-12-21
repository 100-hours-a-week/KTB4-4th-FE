// 익명대화 스토어의 메시지 병합과 복구 기준 관리 동작 검증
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

beforeEach(() => {
  useAnonymousChatStore.getState().reset();
});

function getRecoveryAfterMessageId() {
  return useAnonymousChatStore.getState().recoveryAfterMessageIdByRoomId[ROOM_ID];
}

describe("mergeRoomMessages append", () => {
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

describe("mergeRoomMessages reset", () => {
  it("이전 목록은 버리고 받은 페이지보다 새로운 실시간 메시지는 유지함", () => {
    const store = useAnonymousChatStore.getState();

    store.mergeRoomMessages(ROOM_ID, createPage([9, 10]));
    // 최신 페이지 응답을 기다리는 동안 도착해 응답에는 없는 메시지
    store.applyRealtimeMessage({ ...createMessage(51), roomId: ROOM_ID });
    store.mergeRoomMessages(ROOM_ID, createPage([49, 50]), "reset");

    expect(getMessageIds()).toEqual([49, 50, 51]);
  });
});

describe("놓친 메시지 복구 기준", () => {
  it("복구가 끝나기 전에는 새 메시지를 받고 다시 시작해도 처음 기준을 유지함", () => {
    const store = useAnonymousChatStore.getState();

    store.mergeRoomMessages(ROOM_ID, createPage([9, 10]));
    store.startRoomRecovery(ROOM_ID);
    store.applyRealtimeMessage({ ...createMessage(50), roomId: ROOM_ID });
    store.startRoomRecovery(ROOM_ID);

    expect(getRecoveryAfterMessageId()).toBe(10);
  });

  it("저장된 메시지 없이 시작한 복구도 새 메시지를 기준으로 바꾸지 않음", () => {
    const store = useAnonymousChatStore.getState();

    store.startRoomRecovery(ROOM_ID);
    store.applyRealtimeMessage({ ...createMessage(50), roomId: ROOM_ID });
    store.startRoomRecovery(ROOM_ID);

    expect(getRecoveryAfterMessageId()).toBeNull();
  });

  it("페이지를 받으면 기준을 옮기고 복구가 끝난 뒤에는 최신 메시지부터 새로 시작함", () => {
    const store = useAnonymousChatStore.getState();

    store.mergeRoomMessages(ROOM_ID, createPage([10]));
    store.startRoomRecovery(ROOM_ID);
    store.advanceRoomRecovery(ROOM_ID, 60);
    expect(getRecoveryAfterMessageId()).toBe(60);

    store.finishRoomRecovery(ROOM_ID);
    expect(getRecoveryAfterMessageId()).toBeUndefined();

    store.applyRealtimeMessage({ ...createMessage(70), roomId: ROOM_ID });
    store.startRoomRecovery(ROOM_ID);
    expect(getRecoveryAfterMessageId()).toBe(70);
  });

  it("방을 제거하면 복구 기준도 함께 제거함", () => {
    const store = useAnonymousChatStore.getState();

    store.mergeRoomMessages(ROOM_ID, createPage([10]));
    store.startRoomRecovery(ROOM_ID);
    store.removeRoom(ROOM_ID);

    expect(getRecoveryAfterMessageId()).toBeUndefined();
  });
});
