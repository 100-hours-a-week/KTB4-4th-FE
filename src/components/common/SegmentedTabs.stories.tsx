// 세그먼트 탭의 모양·새 알림 표시와 선택 전환 스토리
import { useArgs } from "storybook/preview-api";
import { fn } from "storybook/test";

import SegmentedTabs from "@/components/common/SegmentedTabs";

import type { Meta, StoryObj } from "@storybook/nextjs-vite";

const meta = {
  component: SegmentedTabs<string>,
  args: {
    ariaLabel: "친구 목록 유형",
    items: [
      { value: "all", label: "전체 친구" },
      { value: "favorite", label: "즐겨찾는 친구" },
    ],
    value: "all",
    variant: "pill",
    onChange: fn(),
  },
  argTypes: {
    value: { control: "text" },
    variant: { control: "inline-radio", options: ["pill", "underline"] },
  },
  // 탭을 눌러 바뀐 선택 값을 Controls의 value에도 반영함
  render: function Render(args) {
    const [, updateArgs] = useArgs<typeof args>();

    return (
      <SegmentedTabs
        {...args}
        onChange={(value) => {
          args.onChange(value);
          updateArgs({ value });
        }}
      />
    );
  },
} satisfies Meta<typeof SegmentedTabs<string>>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Pill: Story = {
  name: "둥근 배경형",
};

export const Underline: Story = {
  name: "밑줄형",
  args: {
    ariaLabel: "대화 목록 유형",
    items: [
      { value: "SENT", label: "내가 물어본" },
      { value: "RECEIVED", label: "나에게 물어본" },
    ],
    value: "SENT",
    variant: "underline",
  },
};

export const WithNotification: Story = {
  name: "새 알림 표시",
  args: {
    ...Underline.args,
    items: [
      { value: "SENT", label: "내가 물어본" },
      { value: "RECEIVED", label: "나에게 물어본", hasNotification: true },
    ],
  },
};
