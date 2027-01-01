// AI 취향 요약 영역의 기본·긴 요약·긴 닉네임 스토리
import AiSummarySection from "@/components/common/AiSummarySection";

import type { Meta, StoryObj } from "@storybook/nextjs-vite";

const meta = {
  component: AiSummarySection,
  args: {
    nickname: "니쥬",
    summary: "차분한 색감의 소품과 오래 쓸 수 있는 물건을 좋아해요.",
  },
} satisfies Meta<typeof AiSummarySection>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  name: "기본",
};

export const LongSummary: Story = {
  name: "긴 요약",
  args: {
    summary:
      "주말에는 가까운 산으로 캠핑을 떠나고, 직접 내린 커피를 마시며 쉬는 시간을 좋아해요. 화려한 장식보다 차분한 색감과 자연 소재를 선호하고, 한번 사면 오래 쓸 수 있는 실용적인 물건을 고르는 편이에요.",
  },
};

export const LongNickname: Story = {
  name: "긴 닉네임",
  args: {
    nickname: "닉네임이아주아주길어서한줄에다들어가지않는사용자",
  },
};
