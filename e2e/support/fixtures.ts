// 두 테스트 계정으로 로그인한 독립된 브라우저 창을 제공하는 Playwright fixture
import { test as base, type Browser, type Page } from "@playwright/test";

import { getAuthStatePath, type TestUser } from "./testAccounts";

type ChatFixtures = {
  userAPage: Page;
  userBPage: Page;
};

async function openUserPage(browser: Browser, user: TestUser) {
  const context = await browser.newContext({ storageState: getAuthStatePath(user) });

  return context.newPage();
}

export const test = base.extend<ChatFixtures>({
  userAPage: async ({ browser }, provide) => {
    const page = await openUserPage(browser, "A");
    await provide(page);
    await page.context().close();
  },
  userBPage: async ({ browser }, provide) => {
    const page = await openUserPage(browser, "B");
    await provide(page);
    await page.context().close();
  },
});

export { expect } from "@playwright/test";
