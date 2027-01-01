// 페이지 제목·설명 인트로의 기본·두 줄 제목·긴 설명 스토리
import PageIntro from "@/components/common/PageIntro";

import type { Meta, StoryObj } from "@storybook/nextjs-vite";

const meta = {
  component: PageIntro,
  args: {
    title: "테스트 계정으로 로그인해 주세요.",
    description: "외부 평가용으로 제공된 아이디와 비밀번호를 입력해 주세요.",
  },
  argTypes: {
    title: { control: "text" },
  },
} satisfies Meta<typeof PageIntro>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  name: "기본",
};

export const MultilineTitle: Story = {
  name: "두 줄 제목",
  args: {
    title: (
      <>
        좋아하는 것을
        <br />
        알려주세요.
      </>
    ),
    description: "선택한 취향을 바탕으로 선물을 추천해 드려요.",
  },
  argTypes: {
    title: { control: false },
  },
};

export const LongDescription: Story = {
  name: "긴 설명",
  args: {
    description:
      "선택한 취향과 관심사를 바탕으로 어울리는 선물을 추천해 드려요. 취향은 언제든지 설정에서 다시 바꿀 수 있고, 바꾼 내용은 다음 추천부터 반영돼요.",
  },
};
