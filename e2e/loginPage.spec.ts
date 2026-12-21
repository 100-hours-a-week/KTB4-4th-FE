// 테스트 계정 로그인 페이지의 접속 확인 테스트
import { expect, test } from "@playwright/test";

test("테스트 계정 로그인 페이지를 연다", async ({ page }) => {
  await page.goto("/login/demo");

  await expect(page.getByLabel("아이디")).toBeVisible();
  await expect(page.getByLabel("비밀번호")).toBeVisible();
  await expect(page.getByRole("button", { name: "로그인", exact: true })).toBeVisible();
});
