// 공통 모달의 상태별 모양과 여닫기 동작 스토리
import { useArgs } from "storybook/preview-api";
import { fn } from "storybook/test";

import ActionButton from "@/components/common/ActionButton";
import Modal from "@/components/common/Modal";

import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import type { ComponentProps } from "react";

// 선택지 버튼을 눌러도 모달이 닫히도록 연결함
function withClose(
  choice: ComponentProps<typeof Modal>["secondAction"],
  onClose: () => void,
): ComponentProps<typeof Modal>["secondAction"] {
  return choice && { ...choice, onClick: onClose };
}

const meta = {
  component: Modal,
  args: {
    open: true,
    onClose: fn(),
    title: "채팅방을 나가시겠습니까?",
    description: "나가면 대화 내용을 다시 볼 수 없어요.",
    firstAction: { label: "취소" },
    secondAction: { label: "나가기" },
  },
  argTypes: {
    children: { control: false },
    actions: { control: false },
  },
  parameters: {
    // 열린 모달이 문서 전체를 덮거나 서로 겹치지 않도록 스토리마다 iframe에 표시함
    docs: { story: { inline: false, iframeHeight: "360px" } },
  },
  // 모달을 닫으면 Controls의 open에도 반영함
  render: function Render(args) {
    const [, updateArgs] = useArgs<typeof args>();
    const handleClose = () => {
      args.onClose();
      updateArgs({ open: false });
    };

    return (
      <Modal
        {...args}
        onClose={handleClose}
        firstAction={withClose(args.firstAction, handleClose)}
        secondAction={withClose(args.secondAction, handleClose)}
      />
    );
  },
} satisfies Meta<typeof Modal>;

export default meta;

type Story = StoryObj<typeof meta>;

export const TwoActions: Story = {
  name: "버튼 2개",
};

export const SingleAction: Story = {
  name: "버튼 1개",
  args: {
    title: "현재 대화를 이어갈 수 없어요",
    description: "취향 분석을 위한 데이터가 충분하지 않아요",
    actionsClassName: "mt-8",
    firstAction: undefined,
    secondAction: { label: "새로운 대화 시작" },
  },
};

export const WithCloseButton: Story = {
  name: "닫기 버튼",
  args: {
    title: "신고하기",
    description: "신고 사유를 선택해주세요.",
    showCloseButton: true,
    secondAction: { label: "신고하기" },
  },
};

export const HeaderInteractive: Story = {
  name: "헤더 조작 가능",
  args: {
    title: "분석이 예상보다 오래 걸리고 있어요",
    description: "잠시 후 다시 확인하거나 분석 상태를 다시 조회해 주세요.",
    keepHeaderInteractive: true,
    firstAction: { label: "대화로 돌아가기" },
    secondAction: { label: "다시 분석 요청" },
  },
  decorators: [
    (Story) => (
      <>
        {/* 모달이 덮지 않는 서비스 헤더 영역(60px)을 대신함 */}
        <header className="fixed inset-x-0 top-0 mx-auto flex h-[60px] max-w-[var(--app-max-width)] items-center border-b border-border-strong bg-background px-page">
          <button type="button">모달이 열려도 누를 수 있는 헤더 버튼</button>
        </header>
        <Story />
      </>
    ),
  ],
};

export const OpenWithButton: Story = {
  name: "버튼으로 여닫기",
  args: { open: false },
  decorators: [
    (Story) => {
      const [, updateArgs] = useArgs<ComponentProps<typeof Modal>>();

      return (
        <>
          <ActionButton onClick={() => updateArgs({ open: true })}>모달 열기</ActionButton>
          <Story />
        </>
      );
    },
  ],
};
