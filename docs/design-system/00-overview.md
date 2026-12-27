# 00 — Overview

> **Source of truth:** `app/design/README.md`, `app/design/lib/tokens.ts`

## Philosophy

DeskcommCRM is an operational tool for **attendants who spend 8 hours a day in front of the screen**. Every visual decision goes through this filter: what reduces fatigue, what speeds up reading, what sustains focus.

That's why the direction is **soft-tech / calm**:

- **Soft** — greige (warm-gray) neutrals, never slate/zinc; accents low in saturation; shadows in a neutral color, not pure black.
- **Tech** — precise typography, mono tabular data, disciplined hierarchy, purposeful microinteractions.
- **Calm** — no decoration, no celebration, no AI-sparkle, no gradients. Confidence comes from consistency, not effect.

The secondary meta is **not to look generic**. 80% of today's CRMs SaaS converge on the same mold (Inter + Lucide + slate + accent indigo + glassmorphism). DeskcommCRM intentionally diverges in all of these choices.

## Canonical principles

When two decisions seem equally good, this list is the tiebreaker:

1. **Clarity > decoration.** If an element doesn't communicate, it leaves. Decorative shadows, gradients, icons that repeat the label — out.
2. **Calm > vibrant.** High saturation is tiring; Calibrated contrast is more readable than maximum contrast. No accent goes beyond stop 600 in large areas.
3. **Consistency > novelty.** A good choice repeated 100 times is better than 100 unique choices. Components have finite and named variants.
4. **Accessibility > aesthetic.** WCAG AA is floor, not ceiling. Atkinson Hyperlegible was chosen for glyph disambiguation. Focus rings always 2px visible.
5. **Intentional density.** Aerated is default; density only compresses when the content justifies it (data table). Whitespace is not waste, it is breathing.

## Documentation structure

The 11 files in this folder divide the system into layers:

- **00–01** — foundation (philosophy + primitive tokens).
- **02–05** — visual primitives (color, type, density, icon).
- **06** — composition (components).
- **07–08** — behavior (motion, voice).
- **09** — guardrails (anti-patterns).

Read 00 → 09 sequentially once. Then consult on demand via the `README.md` table.

## Versioning

- **v1.0 — locked on 2026-04-28.** The 5 choices (Sage, Atkinson, Aerada, Phosphor, IBM Plex Mono) are closed until v2.0. PRs who try to change one of them need RFC.
- Patches are accepted for: new icons, new microcopy examples, hex adjustments by ±2 brightness stops when WCAG fails, new derived components.
- Change history goes to `CHANGELOG.md` when there is the first change.

## References

DeskcommCRM's language borrows specific parts (not entire aesthetics) from four products:

- **Arc browser** — sidebar as "home", hover microinteractions with spatial purpose, neutral palette with 1 highlighted accent.
- **Notion** — airy density (row 56 / gap 24), large humanist typography, hierarchy by weight and size rather than color.
- **Things 3** — absolute calm, lack of ornament, icons with their own weight, mono for data (dates, counters).
- **Mercury (banking)** — operational confidence via consistency, greige palette, numbers in tabular nums, sober tone of voice in microcopy.

What we **don't** care about: Geist sans Vercel/Linear (market saturation), Linear purple (overuse), Mercury's glass (more task than value), Arc's gradients.
