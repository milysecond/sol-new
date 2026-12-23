"use client";

import { useEffect, useRef } from "react";
import { consumeMemeHandoffForForm, type MemeHandoffTarget } from "@/lib/meme-handoff";

export type MemeHandoffPrefill = {
  file: File;
  name: string;
  symbol: string;
  description: string;
  preview: string;
};

/**
 * When the page was opened from /memes (?from=meme), preload the finished meme
 * (image File + preview) and the suggested name / ticker / description once.
 */
export function useMemeHandoffPrefill(
  target: MemeHandoffTarget,
  apply: (h: MemeHandoffPrefill) => void,
): void {
  const applyRef = useRef(apply);
  const done = useRef(false);
  useEffect(() => {
    applyRef.current = apply;
  }, [apply]);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    const h = consumeMemeHandoffForForm(target);
    if (h) applyRef.current(h);
  }, [target]);
}
