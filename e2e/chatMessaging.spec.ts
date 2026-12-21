// 익명대화 메시지가 실제 WebSocket으로 상대 화면에 도착하는지 확인하는 테스트
import { createMessageTag, getTaggedMessages, openChatRoom, sendMessage } from "./support/chatRoom";
import { expect, test } from "./support/fixtures";

test("서로 보낸 메시지가 양쪽 화면에 순서대로 한 번씩 보인다", async ({ userAPage, userBPage }) => {
  const tag = createMessageTag();
  const messages = [`${tag} A가 보냄`, `${tag} B가 답장`, `${tag} A가 다시 보냄`];

  await Promise.all([openChatRoom(userAPage), openChatRoom(userBPage)]);

  await sendMessage(userAPage, messages[0]);
  await expect(getTaggedMessages(userBPage, tag)).toHaveText(messages.slice(0, 1));

  await sendMessage(userBPage, messages[1]);
  await expect(getTaggedMessages(userAPage, tag)).toHaveText(messages.slice(0, 2));

  await sendMessage(userAPage, messages[2]);
  await expect(getTaggedMessages(userAPage, tag)).toHaveText(messages);
  await expect(getTaggedMessages(userBPage, tag)).toHaveText(messages);
});
