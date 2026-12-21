// 연결이 끊긴 동안 놓친 익명대화 메시지가 재연결 후 복구되는지 확인하는 테스트
import { disconnectChat, reconnectChat } from "./support/chatConnection";
import { createMessageTag, getTaggedMessages, openChatRoom, sendMessage } from "./support/chatRoom";
import { expect, test } from "./support/fixtures";

// 앱이 복구 재시도(1·2·4초 간격)를 모두 마칠 때까지 기다리는 시간
const RECOVERY_RETRY_TIMEOUT_MS = 20_000;

test("끊긴 동안 놓친 메시지를 재연결 후 순서대로 불러온다", async ({ userAPage, userBPage }) => {
  const tag = createMessageTag();
  const beforeDisconnect = `${tag} 끊기기 전`;
  const missedMessages = [`${tag} 놓침1`, `${tag} 놓침2`, `${tag} 놓침3`];
  const afterReconnect = `${tag} 재연결 후`;
  const messagesOfUserA = getTaggedMessages(userAPage, tag);

  await Promise.all([openChatRoom(userAPage), openChatRoom(userBPage)]);
  await sendMessage(userBPage, beforeDisconnect);
  await expect(messagesOfUserA).toHaveText([beforeDisconnect]);

  await disconnectChat(userAPage);
  for (const message of missedMessages) await sendMessage(userBPage, message);
  await expect(messagesOfUserA).toHaveText([beforeDisconnect]);

  await reconnectChat(userAPage);
  await expect(messagesOfUserA).toHaveText([beforeDisconnect, ...missedMessages]);

  await sendMessage(userBPage, afterReconnect);
  await expect(messagesOfUserA).toHaveText([beforeDisconnect, ...missedMessages, afterReconnect]);
});

test("복구에 실패한 뒤 새 메시지를 받아도 다음 재연결에서 놓친 메시지를 모두 불러온다", async ({
  userAPage,
  userBPage,
}) => {
  const tag = createMessageTag();
  const missedMessages = [`${tag} 놓침1`, `${tag} 놓침2`, `${tag} 놓침3`];
  const newMessage = `${tag} 복구 실패 후 새 메시지`;
  const messagesOfUserA = getTaggedMessages(userAPage, tag);
  const isRecoveryRequest = (url: URL) => url.searchParams.has("afterMessageId");
  const failedAfterMessageIds: (string | null)[] = [];

  await Promise.all([openChatRoom(userAPage), openChatRoom(userBPage)]);

  // BE는 그대로 두고 A의 브라우저에서 복구 조회만 실패시킴
  await userAPage.route(isRecoveryRequest, async (route) => {
    failedAfterMessageIds.push(new URL(route.request().url()).searchParams.get("afterMessageId"));
    await route.fulfill({ status: 503, json: { message: "E2E 복구 실패", data: null } });
  });

  await disconnectChat(userAPage);
  for (const message of missedMessages) await sendMessage(userBPage, message);

  await reconnectChat(userAPage);
  await expect(userAPage.getByText("누락된 메시지를 불러오지 못했어요")).toBeVisible({
    timeout: RECOVERY_RETRY_TIMEOUT_MS,
  });

  await sendMessage(userBPage, newMessage);
  await expect(messagesOfUserA).toHaveText([newMessage]);

  await userAPage.unroute(isRecoveryRequest);
  await disconnectChat(userAPage);

  const recoveryRequestPromise = userAPage.waitForRequest((request) =>
    isRecoveryRequest(new URL(request.url())),
  );
  await reconnectChat(userAPage);
  const recoveryRequest = await recoveryRequestPromise;

  await expect(messagesOfUserA).toHaveText([...missedMessages, newMessage]);

  // 새 메시지가 아니라 처음 실패한 위치부터 다시 조회해야 함
  expect(new Set(failedAfterMessageIds).size).toBe(1);
  expect(new URL(recoveryRequest.url()).searchParams.get("afterMessageId")).toBe(
    failedAfterMessageIds[0],
  );
});
