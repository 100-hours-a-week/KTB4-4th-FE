// 글자가 너비에 맞춰 줄어들고 최소 크기에서 줄이 바뀌는 모습을 비교하는 스토리
import AutoFitSingleLineText from "@/components/common/AutoFitSingleLineText";

import type { Meta, StoryObj } from "@storybook/nextjs-vite";

const meta = {
  component: AutoFitSingleLineText,
  args: {
    children: "메시지를 보내지 못했어요.",
    className: "w-full min-w-0 text-center text-body-sm text-danger",
  },
  argTypes: {
    children: { control: "text" },
  },
} satisfies Meta<typeof AutoFitSingleLineText>;

export default meta;

type Story = StoryObj<typeof meta>;

export const ShortText: Story = {
  name: "짧은 글",
};

export const ShrunkText: Story = {
  name: "한 줄로 축소",
  args: {
    children: "일시적인 오류로 취향 분석을 요청하지 못했어요. 잠시 후 다시 시도해 주세요.",
  },
};

export const LongText: Story = {
  name: "최소 크기에서 줄바꿈",
  args: {
    children:
      "일시적인 오류로 취향 분석을 요청하지 못했어요. 잠시 후 다시 시도하거나 새로운 대화를 시작해 주세요.",
  },
};

export const NarrowContainer: Story = {
  name: "좁은 너비",
  args: {
    children: "메시지를 보내지 못했어요. 잠시 후 다시 시도해 주세요.",
  },
  decorators: [
    (Story) => (
      <div className="mx-auto w-1/2 border border-border-strong">
        <Story />
      </div>
    ),
  ],
};
