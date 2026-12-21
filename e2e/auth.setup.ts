// 테스트 계정 두 개로 로그인하고 로그인 상태를 저장하는 사전 준비
import { expect, test as setup, type Page } from "@playwright/test";

import { stubNotificationStream } from "./support/notificationStream";
import { getAuthStatePath, getTestAccount, type TestUser } from "./support/testAccounts";

const TEST_USERS: TestUser[] = ["A", "B"];
// 테스트 전체 제한 시간보다 짧게 두어 실패해도 비밀번호 입력칸을 비울 시간을 남김
const LOGIN_TIMEOUT_MS = 10_000;

async function logIn(page: Page, user: TestUser) {
  const { loginId, password } = getTestAccount(user);

  await page.goto("/login/demo");
  await page.getByLabel("아이디").fill(loginId);
  await page.getByLabel("비밀번호").fill(password);

  const [loginResponse] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === "POST" && response.url().includes("/auth/demo/login"),
      { timeout: LOGIN_TIMEOUT_MS },
    ),
    page.getByRole("button", { name: "로그인", exact: true }).click({ timeout: LOGIN_TIMEOUT_MS }),
  ]);

  expect(
    loginResponse.status(),
    `계정 ${user}로 로그인하지 못했습니다. .env.local의 계정 정보와 BE의 테스트 계정 로그인 설정을 확인해 주세요.`,
  ).toBe(200);
  await expect(page, `계정 ${user}는 온보딩을 마친 상태여야 합니다.`).toHaveURL("/");
}

for (const user of TEST_USERS) {
  setup(`계정 ${user}로 로그인한다`, async ({ page }) => {
    await stubNotificationStream(page.context());

    try {
      await logIn(page, user);
    } catch (error) {
      // 실패 기록(error-context.md)에 입력한 비밀번호가 남지 않도록 화면을 비움
      await page.goto("about:blank");
      throw error;
    }

    await page.context().storageState({ path: getAuthStatePath(user) });
  });
}
