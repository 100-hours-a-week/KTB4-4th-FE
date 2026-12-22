// 테스트 대화방(E2E_CHAT_ROOM_ID)과 별도로 종료할 대화방을 API로 만들고 나가는 E2E 테스트 도구 모음
import { expect, type Page } from "@playwright/test";

import { getChatRoomId } from "./testAccounts";

const API_PREFIX = "/api/v1";

interface ApiResponse<TData> {
  data: TData;
}

// 페이지와 같은 브라우저의 로그인 쿠키로 요청하며, 상태를 바꾸는 요청에는 CSRF 토큰을 붙임
async function requestApi<TData>(
  page: Page,
  method: "GET" | "POST" | "PUT",
  path: string,
  body?: object,
) {
  const headers: Record<string, string> = {};

  if (method !== "GET") {
    const csrfResponse = await page.request.get(`${API_PREFIX}/auth/csrf`);
    const { data } = (await csrfResponse.json()) as ApiResponse<{ token: string }>;

    headers["X-XSRF-TOKEN"] = data.token;
  }

  const response = await page.request.fetch(`${API_PREFIX}${path}`, {
    method,
    headers,
    data: body,
  });

  expect(response.ok(), `${method} ${path} 요청이 ${response.status()}로 실패했습니다.`).toBe(true);

  const text = await response.text();

  return (text ? (JSON.parse(text) as ApiResponse<TData>).data : null) as TData;
}

// 물어본 사람이 테스트 대화방과 다른 상품으로 새 대화방을 만듦
// 같은 사람·같은 상품의 진행 중인 방이 있으면 서버가 그 방을 돌려주므로 테스트 대화방과 상품을 다르게 고름
export async function createEndableChatRoom(questionerPage: Page) {
  const testRoom = await requestApi<{
    targetUserId: number | null;
    product: { productId: number };
  }>(questionerPage, "GET", `/anonymous-chats/${getChatRoomId()}`);

  if (!testRoom.targetUserId) {
    throw new Error("E2E_CHAT_ROOM_ID 대화방에서 계정 B가 물어본 사람이어야 합니다.");
  }

  const recommendations = await requestApi<{ items: { productId: number }[] }>(
    questionerPage,
    "GET",
    `/users/${testRoom.targetUserId}/gift-recommendations`,
  );
  const product = recommendations.items.find(
    ({ productId }) => productId !== testRoom.product.productId,
  );

  if (!product) throw new Error("테스트 대화방과 다른 선물 추천 상품이 없습니다.");

  const room = await requestApi<{ roomId: number }>(questionerPage, "POST", "/anonymous-chats", {
    recipientUserId: testRoom.targetUserId,
    productId: product.productId,
  });

  return String(room.roomId);
}

export async function leaveChatRoom(page: Page, roomId: string) {
  await requestApi(page, "PUT", `/anonymous-chats/${roomId}/leave`);
}

export async function getSavedMessageContents(page: Page, roomId: string) {
  const { items } = await requestApi<{ items: { content: string }[] }>(
    page,
    "GET",
    `/anonymous-chats/${roomId}/messages?size=50`,
  );

  return items.map(({ content }) => content);
}
