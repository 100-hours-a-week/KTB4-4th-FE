// 스토리에서 입력 중인 글은 바로 표시하고 입력란을 벗어날 때만 Controls에 전달하는 컴포넌트
import { useState, type ReactNode } from "react";

type DraftValueProps = {
  value: string;
  onCommit: (value: string) => void;
  children: (draft: string, setDraft: (value: string) => void) => ReactNode;
};

// useArgs는 값을 늦게 반영해 입력 중에 쓰면 커서가 움직이고 한글 조합이 끊길 수 있음
// useArgs와 React 훅은 같은 render 함수에서 함께 쓸 수 없어 별도 컴포넌트로 분리함
export default function DraftValue({ value, onCommit, children }: DraftValueProps) {
  const [draft, setDraft] = useState(value);
  const [previousValue, setPreviousValue] = useState(value);

  // Controls에서 값을 바꾸면 화면의 입력 값도 맞춤
  if (value !== previousValue) {
    setPreviousValue(value);
    setDraft(value);
  }

  return <div onBlur={() => onCommit(draft)}>{children(draft, setDraft)}</div>;
}
