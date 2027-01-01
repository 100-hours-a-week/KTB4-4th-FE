// 입력 폼이 들어간 공통 모달 스토리
import { useArgs } from "storybook/preview-api";
import { fn } from "storybook/test";

import FormModal from "@/components/common/FormModal";
import DraftValue from "@/testing/storybook/DraftValue";

import type { Meta, StoryObj } from "@storybook/nextjs-vite";

const meta = {
  component: FormModal,
  args: {
    open: true,
    onClose: fn(),
    title: "피드백 보내기",
    description: "어떤 상황에서 문제가 생겼는지 알려주시면 빠르게 확인할게요.",
    fields: {
      selectLabel: "어떤 문제였나요? (필수)",
      selectOptions: [
        { value: "connection", label: "연결 문제" },
        { value: "display", label: "화면 표시 문제" },
        { value: "other", label: "기타 문제" },
      ],
      selectValue: "",
      onSelectChange: () => {},
      selectPlaceholder: "문제 유형을 선택해 주세요",
      selectRequired: true,
      textareaLabel: "자세한 상황 (필수)",
      textareaValue: "",
      onTextareaChange: () => {},
      textareaPlaceholder: "어떤 동작을 하다가 문제가 생겼는지 적어주세요.",
    },
    firstAction: { label: "취소" },
    secondAction: { label: "보내기" },
  },
  argTypes: {
    actions: { control: false },
  },
  parameters: {
    docs: { story: { inline: false, iframeHeight: "520px" } },
  },
  // 선택한 값과 닫힘 상태는 바로, 입력한 글은 입력란을 벗어날 때 Controls에도 반영함
  render: function Render(args) {
    const [, updateArgs] = useArgs<typeof args>();
    const { fields, firstAction, secondAction } = args;
    const handleClose = () => {
      args.onClose();
      updateArgs({ open: false });
    };

    return (
      <DraftValue
        value={fields.textareaValue}
        onCommit={(textareaValue) => updateArgs({ fields: { ...fields, textareaValue } })}
      >
        {(textareaValue, setTextareaValue) => (
          <FormModal
            {...args}
            onClose={handleClose}
            fields={{
              ...fields,
              onSelectChange: (selectValue) =>
                updateArgs({ fields: { ...fields, selectValue, textareaValue } }),
              textareaValue,
              onTextareaChange: setTextareaValue,
            }}
            firstAction={firstAction && { ...firstAction, onClick: handleClose }}
            // 실제 피드백 모달처럼 두 값을 모두 입력해야 보낼 수 있음
            secondAction={
              secondAction && {
                ...secondAction,
                disabled: !fields.selectValue || !textareaValue.trim(),
                onClick: handleClose,
              }
            }
          />
        )}
      </DraftValue>
    );
  },
} satisfies Meta<typeof FormModal>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  name: "입력 폼 모달",
};
