// 익명대화방에 들어가 메시지를 보내고 찾는 E2E 테스트 도구 모음
import { randomUUID } from "node:crypto";

import { expect, type Page } from "@playwright/test";

import { waitForChatConnection } from "./chatConnection";
import { getChatRoomId } from "./testAccounts";

// 같은 대화방을 계속 쓰므로 이번 실행에서 보낸 메시지만 구분할 수 있는 꼬리표를 붙임
export function createMessageTag() {
  return `e2e-${randomUUID().slice(0, 8)}`;
}

export async function openChatRoom(page: Page, roomId = getChatRoomId()) {
  await page.goto(`/chat/${roomId}`);
  await expect(page.getByPlaceholder("메시지 입력")).toBeEnabled();
  await waitForChatConnection(page);
}

// 화면에 보이는 순서대로 꼬리표가 붙은 메시지 문구를 찾음
export function getTaggedMessages(page: Page, tag: string) {
  return page.getByRole("log").locator("article p").filter({ hasText: tag });
}

// 서버가 저장을 확인해 전송 중 표시가 사라질 때까지 기다림
export async function sendMessage(page: Page, content: string) {
  const input = page.getByPlaceholder("메시지 입력");

  await input.fill(content);
  await input.press("Enter");

  const message = page
    .getByRole("article", { name: "내 메시지" })
    .filter({ has: page.getByText(content, { exact: true }) });

  await expect(message).toHaveCount(1);
  await expect(message.getByText("전송 중")).toHaveCount(0);
  await expect(message.getByRole("alert")).toHaveCount(0);
}
