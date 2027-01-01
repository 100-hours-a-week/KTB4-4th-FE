// 모달 입력 폼의 빈 값·입력·오류 상태 스토리
import { useArgs } from "storybook/preview-api";
import { fn } from "storybook/test";

import ModalFormFields from "@/components/common/ModalFormFields";
import DraftValue from "@/testing/storybook/DraftValue";

import type { Meta, StoryObj } from "@storybook/nextjs-vite";

const meta = {
  component: ModalFormFields,
  args: {
    selectLabel: "어떤 문제였나요? (필수)",
    selectOptions: [
      { value: "connection", label: "연결 문제" },
      { value: "display", label: "화면 표시 문제" },
      { value: "other", label: "기타 문제" },
    ],
    selectValue: "",
    onSelectChange: fn(),
    selectPlaceholder: "문제 유형을 선택해 주세요",
    selectRequired: true,
    textareaLabel: "자세한 상황 (필수)",
    textareaValue: "",
    onTextareaChange: fn(),
    textareaPlaceholder: "어떤 동작을 하다가 문제가 생겼는지 적어주세요.",
  },
  // 선택한 값은 바로, 입력한 글은 입력란을 벗어날 때 Controls에도 반영함
  render: function Render(args) {
    const [, updateArgs] = useArgs<typeof args>();

    return (
      <DraftValue
        value={args.textareaValue}
        onCommit={(textareaValue) => updateArgs({ textareaValue })}
      >
        {(textareaValue, setTextareaValue) => (
          <ModalFormFields
            {...args}
            onSelectChange={(selectValue) => {
              args.onSelectChange(selectValue);
              updateArgs({ selectValue });
            }}
            textareaValue={textareaValue}
            onTextareaChange={(value) => {
              args.onTextareaChange(value);
              setTextareaValue(value);
            }}
          />
        )}
      </DraftValue>
    );
  },
} satisfies Meta<typeof ModalFormFields>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Empty: Story = {
  name: "빈 값",
};

export const Filled: Story = {
  name: "입력",
  args: {
    selectValue: "display",
    textareaValue: "상품 목록에서 이미지가 보이지 않아요.",
  },
};

export const WithError: Story = {
  name: "오류",
  args: {
    ...Filled.args,
    errorMessage: "오류 피드백을 전송하지 못했습니다.",
  },
};
