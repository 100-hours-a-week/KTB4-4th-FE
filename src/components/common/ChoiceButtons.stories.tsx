// 선택지 버튼의 개수·비활성 상태 스토리
import ChoiceButtons from "@/components/common/ChoiceButtons";

import type { Meta, StoryObj } from "@storybook/nextjs-vite";

const meta = {
  component: ChoiceButtons,
  args: {
    first: { label: "취소" },
    second: { label: "나가기" },
  },
} satisfies Meta<typeof ChoiceButtons>;

export default meta;

type Story = StoryObj<typeof meta>;

export const TwoChoices: Story = {
  name: "버튼 2개",
};

export const SingleChoice: Story = {
  name: "버튼 1개",
  args: {
    first: undefined,
    second: { label: "닫기" },
  },
};

export const Disabled: Story = {
  name: "비활성",
  args: {
    first: { label: "취소", disabled: true },
    second: { label: "나가는 중", disabled: true },
  },
};
