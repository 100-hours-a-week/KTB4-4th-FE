// 모든 스토리에 서비스와 같은 전역 스타일·웹폰트·모바일 너비를 적용하는 Storybook 화면 설정
import { KAKAO_SMALL_SANS_STYLESHEET } from "@/app/fonts";

import type { Preview } from "@storybook/nextjs-vite";

import "@/app/globals.css";

const preview: Preview = {
  tags: ["autodocs"],
  parameters: {
    layout: "fullscreen",
  },
  decorators: [
    (Story) => (
      <>
        <link rel="stylesheet" href={KAKAO_SMALL_SANS_STYLESHEET} precedence="default" />
        {/* mobile-layout은 화면 전체 높이를 차지해 문서에 스토리를 나열할 수 없으므로 너비와 배경만 맞춤 */}
        <div className="mx-auto w-full max-w-[var(--app-max-width)] bg-background p-page">
          <Story />
        </div>
      </>
    ),
  ],
};

export default preview;
