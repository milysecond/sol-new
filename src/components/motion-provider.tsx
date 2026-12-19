"use client";

import { MotionConfig } from "motion/react";

/**
 * App-wide Motion defaults: quick, snappy springs, and every Motion animation
 * respects the user's "reduce motion" setting (transforms are skipped).
 */
export function MotionProvider({ children }: { children: React.ReactNode }) {
  return (
    <MotionConfig
      reducedMotion="user"
      transition={{ type: "spring", stiffness: 520, damping: 38, mass: 0.8 }}
    >
      {children}
    </MotionConfig>
  );
}
