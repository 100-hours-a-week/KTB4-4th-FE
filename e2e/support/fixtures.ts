// 두 테스트 계정으로 로그인한 독립된 브라우저 창을 제공하는 Playwright fixture
import { test as base, type Browser, type Page } from "@playwright/test";

import { recordChatConnection } from "./chatConnection";
import { stubNotificationStream } from "./notificationStream";
import { getAuthStatePath, type TestUser } from "./testAccounts";

type ChatFixtures = {
  userAPage: Page;
  userBPage: Page;
};

async function withUserPage(
  browser: Browser,
  user: TestUser,
  provide: (page: Page) => Promise<void>,
) {
  const authStatePath = getAuthStatePath(user);
  const context = await browser.newContext({ storageState: authStatePath });

  await recordChatConnection(context);
  await stubNotificationStream(context);
  await provide(await context.newPage());

  // 앱이 토큰을 갱신하면 이전 토큰은 무효가 되므로 다음 테스트가 최신 로그인 상태를 이어받도록 저장함
  await context.storageState({ path: authStatePath });
  await context.close();
}

export const test = base.extend<ChatFixtures>({
  userAPage: ({ browser }, provide) => withUserPage(browser, "A", provide),
  userBPage: ({ browser }, provide) => withUserPage(browser, "B", provide),
});

export { expect } from "@playwright/test";
