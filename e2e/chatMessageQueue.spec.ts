// 연결이 끊긴 동안 보낸 익명대화 메시지가 재연결 후 순서대로 한 번씩 자동 전송되는지 확인하는 테스트

import { disconnectChat, reconnectChat } from "./support/chatConnection";
import { createMessageTag, getTaggedMessages, openChatRoom } from "./support/chatRoom";
import { expect, test } from "./support/fixtures";

import type { Page } from "@playwright/test";

// 끊긴 상태라 서버 확인을 기다릴 수 없으므로 입력만 하고 대기 표시를 확인함
async function sendMessageWhileDisconnected(page: Page, content: string) {
  const input = page.getByPlaceholder("메시지 입력");

  await input.fill(content);
  await input.press("Enter");

  const message = page
    .getByRole("article", { name: "내 메시지" })
    .filter({ has: page.getByText(content, { exact: true }) });

  await expect(message.getByText("연결되면 전송")).toBeVisible();
  await expect(message.getByRole("alert")).toHaveCount(0);
}

test("끊긴 동안 보낸 메시지를 재연결 후 쓴 순서대로 한 번씩 전송한다", async ({
  userAPage,
  userBPage,
}) => {
  const tag = createMessageTag();
  const queuedMessages = [`${tag} 대기1`, `${tag} 대기2`, `${tag} 대기3`];
  const messagesOfUserA = getTaggedMessages(userAPage, tag);
  const messagesOfUserB = getTaggedMessages(userBPage, tag);

  await Promise.all([openChatRoom(userAPage), openChatRoom(userBPage)]);

  await disconnectChat(userAPage);
  for (const message of queuedMessages) await sendMessageWhileDisconnected(userAPage, message);

  // 다시 연결되기 전에는 상대에게 전달되지 않음
  await expect(messagesOfUserB).toHaveCount(0);

  await reconnectChat(userAPage);
  await expect(messagesOfUserB).toHaveText(queuedMessages);
  await expect(userAPage.getByRole("log").getByText(/^(전송 중|연결되면 전송)$/)).toHaveCount(0);
  await expect(messagesOfUserA).toHaveText(queuedMessages);

  // 서버에 한 번씩만 저장됐는지 새로 불러와 확인함
  await openChatRoom(userBPage);
  await expect(messagesOfUserB).toHaveText(queuedMessages);
});
