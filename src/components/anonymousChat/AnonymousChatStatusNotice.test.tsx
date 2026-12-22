// 익명대화 입력창 위에 연결 끊김·재연결 포기·복구 실패 상태를 안내하는 컴포넌트 검증
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import AnonymousChatStatusNotice from "@/components/anonymousChat/AnonymousChatStatusNotice";
import { useAnonymousChatStore } from "@/stores/anonymousChatStore";

const RECONNECTING_MESSAGE = "연결이 끊겨 다시 연결하는 중이에요. 보낸 메시지는 연결되면 전송돼요.";
const DISCONNECTED_MESSAGE = "연결이 끊겼어요.";
const RECOVERY_FAILED_MESSAGE = "누락된 메시지를 불러오지 못했어요.";
const NOTICE_DELAY_MS = 2_000;

const mocks = vi.hoisted(() => ({ openSocket: vi.fn() }));

vi.mock("@/lib/websocket/anonymousChatSocket", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  openAnonymousChatSocket: mocks.openSocket,
}));

function setConnectionStatus(status: "connecting" | "connected" | "reconnecting" | "disconnected") {
  act(() => useAnonymousChatStore.getState().setConnectionStatus(status));
}

function renderNotice(hasRecoveryFailed = false) {
  const onRetryRecovery = vi.fn();
  const view = render(
    <AnonymousChatStatusNotice
      hasRecoveryFailed={hasRecoveryFailed}
      onRetryRecovery={onRetryRecovery}
    />,
  );

  return { ...view, onRetryRecovery };
}

beforeEach(() => {
  vi.useFakeTimers();
  mocks.openSocket.mockClear();
  useAnonymousChatStore.getState().reset();
  useAnonymousChatStore.getState().setConnectionStatus("connected");
});

afterEach(() => {
  vi.useRealTimers();
});

describe("연결 끊김", () => {
  it("연결된 상태에서는 아무것도 표시하지 않는다", () => {
    const { container } = renderNotice();

    expect(container.innerHTML).toBe("");
  });

  it("다시 연결하는 상태가 2초 넘게 이어질 때만 안내한다", () => {
    renderNotice();

    setConnectionStatus("reconnecting");
    act(() => vi.advanceTimersByTime(NOTICE_DELAY_MS - 1));
    expect(screen.queryByText(RECONNECTING_MESSAGE)).toBeNull();

    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByText(RECONNECTING_MESSAGE)).not.toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("2초 안에 다시 연결되면 안내하지 않는다", () => {
    renderNotice();

    setConnectionStatus("reconnecting");
    act(() => vi.advanceTimersByTime(NOTICE_DELAY_MS - 1));
    setConnectionStatus("connected");
    act(() => vi.advanceTimersByTime(NOTICE_DELAY_MS));

    expect(screen.queryByText(RECONNECTING_MESSAGE)).toBeNull();
  });

  it("다시 연결되면 안내를 바로 지운다", () => {
    renderNotice();

    setConnectionStatus("reconnecting");
    act(() => vi.advanceTimersByTime(NOTICE_DELAY_MS));
    setConnectionStatus("connected");

    expect(screen.queryByText(RECONNECTING_MESSAGE)).toBeNull();
  });
});

describe("다시 연결을 포기한 상태", () => {
  it("끊김을 안내하고 다시 연결 버튼을 누르면 연결을 다시 시작한다", () => {
    renderNotice();

    setConnectionStatus("disconnected");
    act(() => vi.advanceTimersByTime(NOTICE_DELAY_MS));
    fireEvent.click(screen.getByRole("button", { name: "다시 연결" }));

    expect(screen.getByText(DISCONNECTED_MESSAGE)).not.toBeNull();
    expect(mocks.openSocket).toHaveBeenCalledTimes(1);
  });

  it("차단으로 끊긴 경우에는 다시 연결 버튼을 표시하지 않는다", () => {
    renderNotice();

    act(() =>
      useAnonymousChatStore
        .getState()
        .setConnectionError({ code: "USER_BLOCKED", message: "차단된 사용자입니다.", data: null }),
    );
    setConnectionStatus("disconnected");
    act(() => vi.advanceTimersByTime(NOTICE_DELAY_MS));

    expect(screen.getByText(DISCONNECTED_MESSAGE)).not.toBeNull();
    expect(screen.queryByRole("button", { name: "다시 연결" })).toBeNull();
  });
});

describe("놓친 메시지 복구 실패", () => {
  it("안내하고 다시 불러오기 버튼을 누르면 복구를 다시 시도한다", () => {
    const { onRetryRecovery } = renderNotice(true);

    fireEvent.click(screen.getByRole("button", { name: "다시 불러오기" }));

    expect(screen.getByText(RECOVERY_FAILED_MESSAGE)).not.toBeNull();
    expect(onRetryRecovery).toHaveBeenCalledTimes(1);
  });

  it("연결이 끊긴 안내를 복구 실패보다 먼저 보여 준다", () => {
    renderNotice(true);

    setConnectionStatus("reconnecting");
    act(() => vi.advanceTimersByTime(NOTICE_DELAY_MS));

    expect(screen.getByText(RECONNECTING_MESSAGE)).not.toBeNull();
    expect(screen.queryByText(RECOVERY_FAILED_MESSAGE)).toBeNull();
  });
});
