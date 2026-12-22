// 서버가 메시지를 저장했지만 앱이 저장 확인을 받지 못한 경우에도 메시지가 한 번만, 보낸 상태로 보이는지 확인하는 테스트

import { waitForChatConnection } from "./support/chatConnection";
import { createMessageTag, getTaggedMessages, openChatRoom } from "./support/chatRoom";
import {
  createEndableChatRoom,
  getSavedMessageContents,
  leaveChatRoom,
} from "./support/chatRoomApi";
import { controlChatServerReply } from "./support/chatServerReply";
import { expect, test } from "./support/fixtures";
import { getChatRoomId } from "./support/testAccounts";

import type { Page } from "@playwright/test";

// 앱이 응답을 10초 기다린 뒤 서버에 저장 여부를 확인할 때까지의 여유
const RESPONSE_CHECK_TIMEOUT_MS = 20_000;

function getMyMessage(page: Page, content: string) {
  return page
    .getByRole("article", { name: /^내 메시지/ })
    .filter({ has: page.getByText(content, { exact: true }) });
}

async function typeMessage(page: Page, content: string) {
  await page.getByPlaceholder("메시지 입력").fill(content);
  await page.getByPlaceholder("메시지 입력").press("Enter");
}

// 전송 중·대기·실패 표시 없이 보낸 메시지로 한 번만 보이는지 확인함
async function expectSentOnce(page: Page, content: string, timeout?: number) {
  const message = getMyMessage(page, content);

  await expect(message).toHaveCount(1, { timeout });
  await expect(message.getByText(/^(전송 중|연결되면 전송)$/)).toHaveCount(0, { timeout });
  await expect(message.getByRole("alert")).toHaveCount(0);
}

function countSaved(contents: string[], content: string) {
  return contents.filter((saved) => saved === content).length;
}

test("저장 직후 연결이 끊겨도 다시 연결된 뒤 메시지를 한 번만 보낸 상태로 표시한다", async ({
  userAPage,
  userBPage,
}) => {
  const tag = createMessageTag();
  const content = `${tag} 저장 직후 끊김`;
  const reply = await controlChatServerReply(userAPage);

  await Promise.all([openChatRoom(userAPage), openChatRoom(userBPage)]);

  reply.disconnectBeforeNextReceipt();
  await typeMessage(userAPage, content);
  await userAPage.waitForFunction(() => window.__e2eChatConnection?.isConnected === false);
  await waitForChatConnection(userAPage);

  await expectSentOnce(userAPage, content);
  await expect(getTaggedMessages(userBPage, tag)).toHaveText([content]);
  expect(countSaved(await getSavedMessageContents(userAPage, getChatRoomId()), content)).toBe(1);
});

test("저장 확인 응답만 받지 못하면 10초 뒤 서버에서 확인해 보낸 상태로 표시한다", async ({
  userAPage,
  userBPage,
}) => {
  const tag = createMessageTag();
  const content = `${tag} 응답 유실`;
  const reply = await controlChatServerReply(userAPage);

  await Promise.all([openChatRoom(userAPage), openChatRoom(userBPage)]);

  reply.dropNextReceipt();
  await typeMessage(userAPage, content);
  await expect(getMyMessage(userAPage, content).getByText("전송 중")).toBeVisible();
  await expect(getTaggedMessages(userBPage, tag)).toHaveText([content]);

  await expectSentOnce(userAPage, content, RESPONSE_CHECK_TIMEOUT_MS);
  expect(countSaved(await getSavedMessageContents(userAPage, getChatRoomId()), content)).toBe(1);
});

test("저장 직후 끊긴 동안 상대가 나가도 저장된 메시지를 실패로 표시하지 않는다", async ({
  userAPage,
  userBPage,
}) => {
  const content = `${createMessageTag()} 저장 직후 끊김 후 종료`;
  // 테스트 대화방은 다른 테스트가 계속 쓰므로 종료해도 되는 대화방을 새로 만듦
  const roomId = await createEndableChatRoom(userBPage);
  const reply = await controlChatServerReply(userAPage);

  await openChatRoom(userAPage, roomId);

  reply.disconnectBeforeNextReceipt({ keepDisconnected: true });
  await typeMessage(userAPage, content);
  await userAPage.waitForFunction(() => window.__e2eChatConnection?.isConnected === false);

  await leaveChatRoom(userBPage, roomId);
  reply.allowReconnect();
  await waitForChatConnection(userAPage);

  await expectSentOnce(userAPage, content);
  expect(countSaved(await getSavedMessageContents(userAPage, roomId), content)).toBe(1);
});
