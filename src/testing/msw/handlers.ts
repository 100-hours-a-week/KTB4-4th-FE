// 단위 테스트에서 공통으로 쓰는 기본 API 응답 모음
import { http, HttpResponse } from "msw";

// 놓친 메시지가 없는 진행 중인 대화방을 기본 상태로 둠
export const handlers = [
  http.get("*/api/v1/anonymous-chats/:roomId/messages", () =>
    HttpResponse.json({
      message: "익명대화 메시지를 조회했습니다.",
      data: {
        targetName: null,
        roomStatus: "ACTIVE",
        endedReason: null,
        endedAt: null,
        items: [],
      },
      nextCursor: null,
      hasNext: false,
    }),
  ),
];
