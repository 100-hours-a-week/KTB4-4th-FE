// 브라우저 환경이 필요한 훅·스토어 단위 테스트용 Vitest 설정
import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    environment: "jsdom",
    // node --test로 실행하는 기존 *.test.mjs는 대상에서 제외함
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["./src/testing/setup.ts"],
    // 테스트마다 vi.fn의 호출 기록·구현을 초기화하고 vi.spyOn으로 바꾼 함수를 원래대로 되돌림
    mockReset: true,
    restoreMocks: true,
  },
});
