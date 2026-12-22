// 연결이 끊긴 동안 상대가 나가 대화방이 끝나면 대기 메시지를 보내지 않고 재전송할 수 없는 실패로 표시하는지 확인하는 테스트
import { disconnectChat, reconnectChat } from "./support/chatConnection";
import { createMessageTag, openChatRoom } from "./support/chatRoom";
import {
  createEndableChatRoom,
  getSavedMessageContents,
  leaveChatRoom,
} from "./support/chatRoomApi";
import { expect, test } from "./support/fixtures";

test("끊긴 동안 상대가 나가면 대기 메시지를 보내지 않고 재전송할 수 없는 실패로 표시한다", async ({
  userAPage,
  userBPage,
}) => {
  const content = `${createMessageTag()} 종료 전 대기`;
  // 테스트 대화방은 다른 테스트가 계속 쓰므로 종료해도 되는 대화방을 새로 만듦
  const roomId = await createEndableChatRoom(userBPage);
  const message = userAPage
    .getByRole("article", { name: /^내 메시지/ })
    .filter({ has: userAPage.getByText(content, { exact: true }) });

  await openChatRoom(userAPage, roomId);

  await disconnectChat(userAPage);
  await userAPage.getByPlaceholder("메시지 입력").fill(content);
  await userAPage.getByPlaceholder("메시지 입력").press("Enter");
  await expect(message.getByText("연결되면 전송")).toBeVisible();

  await leaveChatRoom(userBPage, roomId);
  await reconnectChat(userAPage);

  await expect(message.getByRole("alert")).toHaveText("종료된 대화방이라 보내지 못했어요.");
  await expect(message.getByRole("button")).toHaveCount(0);
  expect(await getSavedMessageContents(userAPage, roomId)).not.toContain(content);
});
