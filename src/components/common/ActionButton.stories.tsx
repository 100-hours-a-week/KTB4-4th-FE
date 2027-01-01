// 주요 동작 버튼의 기본·비활성·로딩 상태 스토리
import { fn } from "storybook/test";

import ActionButton from "@/components/common/ActionButton";

import type { Meta, StoryObj } from "@storybook/nextjs-vite";

const meta = {
  component: ActionButton,
  args: {
    children: "저장하기",
    disabled: false,
    isLoading: false,
    onClick: fn(),
  },
  argTypes: {
    children: { control: "text" },
  },
} satisfies Meta<typeof ActionButton>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  name: "기본",
};

export const Disabled: Story = {
  name: "비활성",
  args: { disabled: true },
};

export const Loading: Story = {
  name: "로딩",
  args: { isLoading: true },
};

export const LoadingWithCustomText: Story = {
  name: "로딩 문구 변경",
  args: { isLoading: true, loadingText: "저장 중..." },
};
