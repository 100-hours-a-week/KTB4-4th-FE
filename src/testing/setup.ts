// 모든 단위 테스트에 적용하는 MSW 실행과 테스트 간 상태 정리
import { cleanup } from "@testing-library/react";
import { afterAll, afterEach, beforeAll } from "vitest";

import { server } from "@/testing/msw/server";

const unhandledRequests: string[] = [];

server.events.on("request:unhandled", ({ request }) => {
  unhandledRequests.push(`${request.method} ${request.url}`);
});

beforeAll(() => {
  server.listen({ onUnhandledFrame: "error" });
});

afterEach(() => {
  cleanup();
  server.resetHandlers();

  // 제품 코드가 요청 오류를 처리해 버려도 응답을 준비하지 않은 요청이 드러나도록 테스트를 실패시킴
  const requests = unhandledRequests.splice(0);

  if (requests.length > 0) {
    throw new Error(`응답을 준비하지 않은 요청이 있습니다.\n${requests.join("\n")}`);
  }
});

afterAll(() => {
  server.close();
});
