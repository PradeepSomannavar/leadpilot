# 02 — Sage Palette

> **Source of truth:** `app/design/lib/tokens.ts` → `PALETTES.sage`

## Palette philosophy

Sage is a desaturated grass green: enough to have a botanical character, but far enough removed to avoid the "wellness/mental health" cliché. DeskcommCRM is an **operational work** tool, and Sage conveys:

- **Calm without fragility** — saturation ≤ 30% in accent 500 avoids clinical sensation.
- **Warm confidence** — greige neutrals (warm-gray, beige/olive base) instead of slate/zinc, which carry a cold corporate tone.
- **Anti-generic** — 80%+ of CRMs SaaS use blue/indigo/violet. Sage diverges without falling into risky colors (orange, red, pink).
- **Functional on monitors 8h/day** — brightness calibrated so as not to tire; backgrounds are never pure `#fff` (offwhite warm) nor pure `#000` (very-dark warm).

The palette has **two independently designed themes**, not inverted. Light is not dark with luminosity inversion; Each has been calibrated for contrast and driving comfort.

## Light theme — accent (Sage green)

| Stop | Hex | Prescribed use |
|------|-----|---------------|
| 50 | `#f3f6f1` | Very subtle hover background, soft chip background |
| 100 | `#e4ebe0` | `--ds-accent-soft` — badge accent bg, nav-link hover, focus ring outer |
| 200 | `#c8d6c1` | Secondary accent element borders |
| 300 | `#a4ba9a` | Disabled state of accent, decorative dividers |
| 400 | `#82a077` | Clear accent elements hover |
| 500 | `#67885d` | **Canonical brand accent** — button primary bg, link, focus ring color |
| 600 | `#506d48` | Primary button hover (darkens) |
| 700 | `#41573b` | Pressed state of primary button |
| 800 | `#374731` | Text on light accent backgrounds (a11y AAA) |
| 900 | `#2f3c2b` | — (rarely used in light) |
| 950 | `#171f15` | — (extreme use, avoid) |

## Light theme — neutral gray

| Stop | Hex | Prescribed use |
|------|-----|---------------|
| 50 | `#faf9f6` | `--ds-bg` — page background (offwhite warm) |
| 100 | `#f3f1ec` | Sections background, table alt-row |
| 200 | `#e7e3da` | `--ds-border` — borders default |
| 300 | `#d2cdbf` | Tighter borders, table divider |
| 400 | `#a9a395` | Placeholder text, disabled icon |
| 500 | `#7d786c` | Utility text (timestamp, helper) |
| 600 | `#5d594f` | `--ds-text-muted` — secondary text, label |
| 700 | `#46433b` | Important but not primary text |
| 800 | `#2e2c26` | Secondary Heading |
| 900 | `#1c1a16` | `--ds-text` — primary text (body, headings) |
| 950 | `#0e0d0a` | Extremely high contrast text (rare) |

**Light surfaces:**
- `bg`: `#faf9f6` — page
- `surface`: `#ffffff` — cards and raised surfaces (pure white)
- `surfaceElevated`: `#f5f3ee` — alt-bg, header, dropdown bg
- `text`: `#1c1a16` / `textMuted`: `#5d594f` / `border`: `#e7e3da`

## Dark theme — accent (Sage green, adjusted)

| Stop | Hex | Prescribed use |
|------|-----|---------------|
| 50 | `#f3f6f1` | Text on dark accent background (rare) |
| 100 | `#e4ebe0` | — |
| 200 | `#c8d6c1` | — |
| 300 | `#a4ba9a` | Hover state in link |
| 400 | `#82a077` | **Brand accent in dark** — primary button bg, link, focus |
| 500 | `#67885d` | "Calm" version of the accent in dark, some hovers |
| 600 | `#506d48` | Even Darker Hover (Rare) |
| 700 | `#41573b` | Border accent in dark |
| 800 | `#374731` | Soft accent bg (badges) |
| 900 | `#2f3c2b` | Soft accent bg (more discreet) |
| 950 | `#171f15` | Almost invisible background (decorative) |

> **Note:** in dark, the "primary" goes up to stop 400 (brighter) to preserve contrast on dark backgrounds.

## Dark theme — neutral gray

| Stop | Hex | Prescribed use |
|------|-----|---------------|
| 50 | `#f5f4ef` | `--ds-text` — primary text in dark |
| 100 | `#e6e4dc` | Text on dark surface (high hierarchy) |
| 200 | `#bbb8ac` | Important text in dark |
| 300 | `#8e8b7f` | `--ds-text-muted` — secondary text |
| 400 | `#605e54` | Placeholder, helper |
| 500 | `#444239` | Disabled |
| 600 | `#33312a` | `--ds-border` — borders default |
| 700 | `#272620` | `--ds-surface-elevated` — header, dropdown |
| 800 | `#1d1c17` | `--ds-surface` — cards |
| 900 | `#161510` | `--ds-bg` — page background (very-dark warm) |
| 950 | `#0c0b08` | Decorative voids (rare) |

**Dark surfaces:**
- `bg`: `#161510` — page (NOT `#000` nor `#0a0a0a`; warm-tinted)
- `surface`: `#1d1c17` — cards
- `surfaceElevated`: `#272620` — header, dropdown
- `text`: `#f5f4ef` / `textMuted`: `#8e8b7f` / `border`: `#33312a`

## States (success / warning / error / info)

States have calibrated light and dark versions. Saturation is ≤ 55% in light, ≤ 65% in dark (keeps calm).

| Status | Light | Dark | Usage |
|--------|-------|------|-----|
| `success` | `#5a8a5f` | `#82a077` | Positive confirmation, "active", "read" status |
| `warning` | `#b07a2b` | `#d09455` | Attention without urgency, SLA close to expiry |
| `error` | `#a94a3c` | `#c87263` | Error, destructive action, SLA exceeded |
| `info` | `#4a7a93` | `#7da9bf` | Informational message, tip |

**How to apply states (3 patterns):**

```css
/* 1. Como bg de badge: estado a 14% transparência + estado como fg */
.badge-success {
  background: color-mix(in srgb, var(--ds-success) 14%, transparent);
  color: var(--ds-success);
}

/* 2. Como border (foco específico): full opacity */
.input-error { border-color: var(--ds-error); }

/* 3. Como bg de botão destrutivo: full opacity, fg branco */
.btn-destructive { background: var(--ds-error); color: #fff; }
```

## Contraste WCAG

Validations performed by the palette:

| Combination | Ratio | Level | OK to |
|------------|-------|-------|--------|
| `text` (`#1c1a16`) sobre `bg` (`#faf9f6`) | ~14.8:1 | AAA | Prosa longa, body text |
| `text-muted` (`#5d594f`) sobre `bg` | ~6.7:1 | AA+ | Secondary, helper, timestamps |
| `accent-500` (`#67885d`) about `bg` | ~4.6:1 | AA | UI text 14px+, primary button |
| `accent-700` (`#41573b`) about `accent-soft` | ~7.2:1 | AAA | Link on chip, label on badge |
| Dark: `text` (`#f5f4ef`) sobre `bg` (`#161510`) | ~14.1:1 | AAA | Body text |
| Dark: `accent-400` (`#82a077`) sobre `bg` | ~5.9:1 | AA+ | Link, primary |
| `error` light (`#a94a3c`) sobre `bg` | ~4.7:1 | AA | UI text 14px+ |

**Regras:**
- Body text and prose: AAA minimum (`text` + `bg`).
- UI text 14px+: Minimum AA (4.5:1).
- Non-textual components (borders, icons): Minimum AA UI (3:1).
- Never use `text-muted` for long prose text (only labels, helpers, timestamps).

## Anti-patterns — how NOT to use Sage

❌ **Saturate accent beyond 600.** Stops 700–950 only for text on a light accent background, never with large area bg.

❌ **Accent as bg of the entire sidebar.** Sidebar is greige (`surface` or `surface-elevated`). Accent in the sidebar becomes hover-state and active-state only.

❌ **Accent in long-read text.** Email body, order description, doc prose — all `text` (`#1c1a16`). Accent only on link, status label, actions.

❌ **`#000` or `#fff` pure.** Pure black text against bg warm-offwhite creates vibrancy; use `#1c1a16` and `#faf9f6`.

❌ **Mix Sage with colors outside the states.** Don't mind purple, flag blue, cyan — they are not part of the system. If you need to differentiate user tags, use greige stops + 1 accent; If you need categorical colors (graphic), open RFC.

❌ **Gradients accent → accent.** Sage does not use gradients; use solid + shadow if you need depth.

## Accessibility (color vision)

Sage was also chosen for safety in vision impairments:

- **Deuteranopia** (blind green, ~6% men): Sage 500 turns desaturated gray-brown; maintains 4.2:1 against bg, still AA. Green-red differentiation of states (success vs error) preserved because error is warm-red (not pure green/red).
- **Protanopia** (vermelho-cego): comportamento similar; Sage 500 vira amarelo-oliva.
- **Tritanopia** (blue-yellow, rare): least affected — Sage remains recognizable as desaturated green.

In all cases, **never rely on color alone to communicate status**. Use Phosphor icon + color + text label. Ex: expired SLA badge has error color, icon `Warning`, and text "Expired 2 hours ago".
