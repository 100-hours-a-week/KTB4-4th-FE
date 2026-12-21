// 두 테스트 계정이 같은 익명대화방에 들어갈 수 있는지 확인하는 테스트
import { expect, test } from "./support/fixtures";
import { getChatRoomId } from "./support/testAccounts";

test("질문한 사람과 질문받은 사람이 같은 대화방을 연다", async ({ userAPage, userBPage }) => {
  const chatRoomPath = `/chat/${getChatRoomId()}`;

  await Promise.all([userAPage.goto(chatRoomPath), userBPage.goto(chatRoomPath)]);

  await expect(userAPage.getByPlaceholder("메시지 입력")).toBeEnabled();
  await expect(userBPage.getByPlaceholder("메시지 입력")).toBeEnabled();

  // 한쪽은 질문한 사람, 다른 쪽은 질문받은 사람이어야 서로 다른 계정으로 로그인한 상태임
  const roles = [
    await userAPage.getByText(/^(내가|나에게) 물어본 대화$/).innerText(),
    await userBPage.getByText(/^(내가|나에게) 물어본 대화$/).innerText(),
  ];
  expect(roles.sort()).toEqual(["나에게 물어본 대화", "내가 물어본 대화"]);
});
