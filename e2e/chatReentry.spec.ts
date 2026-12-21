// 대화방에 다시 들어왔을 때 놓친 익명대화 메시지의 중간이 비지 않는지 확인하는 테스트
import { disconnectChat, reconnectChat } from "./support/chatConnection";
import { createMessageTag, getTaggedMessages, openChatRoom, sendMessage } from "./support/chatRoom";
import { expect, test } from "./support/fixtures";
import { getChatRoomId } from "./support/testAccounts";

// 전송 제한(1초에 10개)에 걸리지 않는 개수로도 한 페이지를 넘기도록 한 번에 받는 개수를 20개에서 줄임
const PAGE_SIZE = 5;
const MISSED_MESSAGE_COUNT = 7;

test("한 페이지보다 많이 놓친 뒤 다시 들어와도 이전 메시지까지 빠짐없이 이어진다", async ({
  userAPage,
  userBPage,
}) => {
  const tag = createMessageTag();
  const beforeLeave = `${tag} 나가기 전`;
  const missedMessages = Array.from(
    { length: MISSED_MESSAGE_COUNT },
    (_, index) => `${tag} 놓침${index + 1}`,
  );
  const messagesOfUserA = getTaggedMessages(userAPage, tag);

  await Promise.all([openChatRoom(userAPage), openChatRoom(userBPage)]);
  await sendMessage(userBPage, beforeLeave);
  await expect(messagesOfUserA).toHaveText([beforeLeave]);

  // 새로고침 없이 목록으로 이동해 받아 둔 메시지가 브라우저에 남아 있게 함
  await userAPage.getByRole("link", { name: "뒤로 가기" }).click();
  const chatRoomLink = userAPage.locator(`a[href^="/chat/${getChatRoomId()}?"]`);
  await expect(chatRoomLink).toBeVisible();

  await disconnectChat(userAPage);
  for (const message of missedMessages) await sendMessage(userBPage, message);
  await reconnectChat(userAPage);

  await userAPage.route(
    (url) => url.pathname.endsWith("/messages") && url.searchParams.get("size") === "20",
    async (route) => {
      const url = new URL(route.request().url());

      url.searchParams.set("size", String(PAGE_SIZE));
      await route.continue({ url: url.toString() });
    },
  );
  await chatRoomLink.click();

  // 최신 한 페이지만 보이고, 빠진 구간을 건너뛴 이전 메시지가 바로 붙어 있지 않아야 함
  await expect(messagesOfUserA).toHaveText(missedMessages.slice(-PAGE_SIZE));

  // 맨 위로 올리면 앱이 이전 메시지를 이어서 불러옴
  await userAPage.getByRole("log").hover();
  await expect(async () => {
    await userAPage.mouse.wheel(0, -10_000);
    await expect(messagesOfUserA).toHaveText([beforeLeave, ...missedMessages], { timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
});
