// 단위 테스트의 API 요청을 가로채 가짜 응답을 주는 MSW 서버
import { setupServer } from "msw/node";

import { handlers } from "@/testing/msw/handlers";

export const server = setupServer(...handlers);
