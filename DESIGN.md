---
version: alpha
name: sol.new
description: "Light, whitespace-heavy Solana wallet onboarding: Bricolage Grotesque as the one voice, violet on white, pill logo system."
omitted:
  - section: spacing
    reason: "No spacing scale recorded"
  - section: motion
    reason: "No motion tokens defined"
colors:
  canvas: "#FFFFFF"
  ink: "#0B0A0D"
  black: "#000000"
  gray-50: "#F9FAFB"
  gray-500: "#6A7282"
  gray-700: "#364153"
  keyline: "#E5E7EB"
  tablet: "#24104F"
  violet-400: "#A685FF"
  primary: "#8D54FF"
  violet-600: "#7F22FE"
  purple-500: "#AC4BFF"
typography:
  headline-display:
    fontFamily: Bricolage Grotesque
    fontWeight: 700
  wordmark:
    fontFamily: Bricolage Grotesque
    fontWeight: 700
    letterSpacing: -0.02em
  body-md:
    fontFamily: Bricolage Grotesque
  data:
    fontFamily: ui-monospace
rounded:
  full: 9999px
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    rounded: "{rounded.full}"
---

## Overview

sol.new is a light, premium-utility wallet onboarding site. Sources: taste-catalogue/likes/sol-new.md (live CSS, 31 Aug 2026) and solnew-brand/BRAND-PAGE-SPEC.md (approved 30 Nov 2026: brand page at sol.new/brand, pill lockup in nav, flat tablet favicon). Type sizes are TBD.

## Colors

- White ground, ink #0B0A0D for dark grounds and "sol" on light; greys #F9FAFB, #6A7282, #364153.
- Violets: #A685FF (bolt on tablet), #8D54FF (violet tablet, CTAs), #7F22FE (".new" on light), #AC4BFF (".new" on dark). Tablet disc #24104F.
- Orb gradient in old inline SVG: #E9D5FF to #C084FC to #7C3AED; retired for the mark.

## Typography

**Bricolage Grotesque** (variable 200–800) sitewide; Bold with tight tracking for headlines. System mono for addresses, amounts and code. No second display face.

## Layout

Centered vertical stack, whitespace-heavy, thin 4-segment progress, dense icon+text nav against a sparse hero.

## Shapes

Pill primary CTA; pill (stadium) lockup with radius H/2; tablet is a disc.

## Components

- Tablet mark: disc #24104F with bolt #A685FF on light; violet tablet #8D54FF with white bolt on grounds darker than #24104F.
- Pill lockup: "sol" neutral + ".new" violet; the dot belongs to ".new".
- Clear space: pill 0.5H; tablet 25% of disc diameter.

## Do's and Don'ts

- Do use the flat vector tablet wherever a logo is needed, with the bolt one solid colour.
- Don't use the blister render, photos or AI images as the logo.
- Don't add gradients, glows, bevels or shadows to the mark, or put the tablet in a rounded square.
- Don't set the wordmark in Inter/Geist or all caps.
- Don't use the Solana logo or gradient in the mark, and avoid pharma "take the pill" copy.
- Don't dark-mode the marketing pages by default.
