// 익명대화 입력창 위 연결 끊김·복구 실패 안내가 실제 연결 상태에 맞게 보이고 사라지는지 확인하는 테스트
import { disconnectChat, reconnectChat } from "./support/chatConnection";
import { createMessageTag, getTaggedMessages, openChatRoom, sendMessage } from "./support/chatRoom";
import { expect, test } from "./support/fixtures";

const RECONNECTING_NOTICE = "연결이 끊겨 다시 연결하는 중이에요";
const RECOVERY_FAILED_NOTICE = "누락된 메시지를 불러오지 못했어요.";
// 앱이 복구 재시도(1·2·4초 간격)를 모두 마칠 때까지 기다리는 시간
const RECOVERY_RETRY_TIMEOUT_MS = 20_000;

test("연결이 끊기면 입력창 위에 안내하고 다시 연결되면 안내를 지운다", async ({ userAPage }) => {
  const reconnectingNotice = userAPage.getByText(RECONNECTING_NOTICE);

  await openChatRoom(userAPage);
  await expect(reconnectingNotice).toBeHidden();

  await disconnectChat(userAPage);
  await expect(reconnectingNotice).toBeVisible();

  await reconnectChat(userAPage);
  await expect(reconnectingNotice).toBeHidden();
});

test("놓친 메시지 복구에 실패하면 다시 불러오기로 빠진 메시지를 받는다", async ({
  userAPage,
  userBPage,
}) => {
  const tag = createMessageTag();
  const missedMessages = [`${tag} 놓침1`, `${tag} 놓침2`];
  const messagesOfUserA = getTaggedMessages(userAPage, tag);
  const recoveryFailedNotice = userAPage.getByText(RECOVERY_FAILED_NOTICE);
  const isRecoveryRequest = (url: URL) => url.searchParams.has("afterMessageId");

  await Promise.all([openChatRoom(userAPage), openChatRoom(userBPage)]);

  // BE는 그대로 두고 A의 브라우저에서 복구 조회만 실패시킴
  await userAPage.route(isRecoveryRequest, (route) =>
    route.fulfill({ status: 503, json: { message: "E2E 복구 실패", data: null } }),
  );

  await disconnectChat(userAPage);
  for (const message of missedMessages) await sendMessage(userBPage, message);

  await reconnectChat(userAPage);
  await expect(recoveryFailedNotice).toBeVisible({ timeout: RECOVERY_RETRY_TIMEOUT_MS });
  await expect(messagesOfUserA).toHaveCount(0);

  await userAPage.unroute(isRecoveryRequest);
  await userAPage.getByRole("button", { name: "다시 불러오기" }).click();

  await expect(messagesOfUserA).toHaveText(missedMessages);
  await expect(recoveryFailedNotice).toBeHidden();
});
