"use client";

import type { ClipboardEvent, KeyboardEvent, TextareaHTMLAttributes } from "react";
import { cleanSolanaAddress } from "@/lib/solana-address";

type Props = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "onChange" | "rows"> & {
  value: string;
  /** Receives the cleaned value: no spaces/newlines/invisible chars, URLs unwrapped. */
  onValueChange: (clean: string) => void;
};

/**
 * Address field that shows all 44 characters (wraps onto 2 lines) at 16px, so iOS
 * never zooms. Behaves like a single-value input: Enter submits the form, pasted
 * and typed text is cleaned before it reaches state.
 */
export function AddressInput({ value, onValueChange, className = "", ...rest }: Props) {
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    e.preventDefault();
    onValueChange(cleanSolanaAddress(e.clipboardData.getData("text")));
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      e.currentTarget.form?.requestSubmit();
    }
  };
  return (
    <textarea
      rows={2}
      value={value}
      onChange={(e) => onValueChange(cleanSolanaAddress(e.target.value))}
      onPaste={onPaste}
      onKeyDown={onKeyDown}
      autoComplete="off"
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
      className={`${className} resize-none break-all font-mono leading-snug`}
      {...rest}
    />
  );
}
