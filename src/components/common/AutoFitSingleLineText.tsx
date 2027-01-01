// 컨테이너 너비에 맞춰 글자 크기를 줄이고 최소 크기에서도 넘치면 줄을 바꾸는 텍스트 컴포넌트

"use client";

import { useCallback, useEffect, useLayoutEffect, useRef } from "react";

import type { AriaRole, ReactNode } from "react";

type AutoFitSingleLineTextProps = {
  children: ReactNode;
  className?: string;
  role?: AriaRole;
};

const FITTING_SAFETY_RATIO = 0.99;
// 가장 작은 글자 변수인 --text-caption과 같은 크기(기본 11px)
const MIN_FONT_SIZE_REM = 0.6875;

export default function AutoFitSingleLineText({
  children,
  className,
  role,
}: AutoFitSingleLineTextProps) {
  const containerRef = useRef<HTMLParagraphElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);

  const fitText = useCallback(() => {
    const container = containerRef.current;
    const text = textRef.current;

    if (!container || !text) return;

    text.style.visibility = "hidden";
    text.style.fontSize = "";
    text.style.whiteSpace = "";

    const availableWidth = container.clientWidth;
    const naturalWidth = text.getBoundingClientRect().width;

    if (availableWidth <= 0) return;

    if (naturalWidth <= availableWidth) {
      text.style.visibility = "visible";
      return;
    }

    const baseFontSize = Number.parseFloat(window.getComputedStyle(text).fontSize);
    const fittedFontSize = baseFontSize * (availableWidth / naturalWidth) * FITTING_SAFETY_RATIO;

    const rootFontSize = Number.parseFloat(
      window.getComputedStyle(document.documentElement).fontSize,
    );
    const minFontSize = Math.min(baseFontSize, MIN_FONT_SIZE_REM * rootFontSize);

    if (fittedFontSize < minFontSize) {
      text.style.fontSize = `${minFontSize}px`;
      text.style.whiteSpace = "normal";
    } else {
      text.style.fontSize = `${fittedFontSize}px`;
    }

    text.style.visibility = "visible";
  }, []);

  useLayoutEffect(() => {
    fitText();
  }, [children, fitText]);

  useEffect(() => {
    const container = containerRef.current;

    if (!container) return;

    const resizeObserver = new ResizeObserver(fitText);
    resizeObserver.observe(container);

    let isActive = true;

    void document.fonts.ready.then(() => {
      if (isActive) fitText();
    });

    return () => {
      isActive = false;
      resizeObserver.disconnect();
    };
  }, [fitText]);

  return (
    <p ref={containerRef} role={role} className={`overflow-hidden ${className ?? ""}`}>
      <span
        ref={textRef}
        className="inline-block wrap-anywhere whitespace-nowrap break-keep"
        style={{ visibility: "hidden" }}
      >
        {children}
      </span>
    </p>
  );
}
