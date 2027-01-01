// 취향·관심사 키워드 목록의 종류·개수·긴 닉네임 스토리
import KeywordSection from "@/components/common/KeywordSection";

import type { Meta, StoryObj } from "@storybook/nextjs-vite";

const meta = {
  component: KeywordSection,
  args: {
    category: "취향",
    nickname: "니쥬",
    keywords: ["미니멀", "차분한 색감", "실용적인"],
  },
} satisfies Meta<typeof KeywordSection>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Taste: Story = {
  name: "취향",
};

export const Interest: Story = {
  name: "관심사",
  args: {
    category: "관심사",
    keywords: ["캠핑", "커피", "사진"],
  },
};

export const ManyKeywords: Story = {
  name: "많은 키워드",
  args: {
    keywords: [
      "미니멀",
      "차분한 색감",
      "실용적인",
      "따뜻한 분위기",
      "자연 소재",
      "가벼운",
      "오래 쓰는",
      "향이 은은한",
    ],
  },
};

export const LongNickname: Story = {
  name: "긴 닉네임",
  args: {
    nickname: "닉네임이아주아주길어서한줄에다들어가지않는사용자",
  },
};
