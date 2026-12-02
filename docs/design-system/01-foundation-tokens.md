# 01 — Foundation Tokens

> **Source of truth:** `app/design/lib/tokens.ts` (`SPACING`, `RADII`, `BORDERS`, `SHADOWS`, `Z_INDEX`, `MOTION`)

All DeskcommCRM primitive tokens. Components compose **only** from this layer — never enter literal values (`16px`, `#000`, `300ms`) in feature CSS.

## Spacing

Base 4px. Non-linear scale (4 / 8 / 12 / 16 / 20 / 24 / 32 / 40 / 48 / 64 / 80). No 56, 72 or 96 — if necessary, rethink the layout.

| Token | px | Typical usage |
|-------|----|------------|
| `space-0` | 0 | Reset |
| `space-1` | 4 | Internal gap in badge/pill, icon+label too close together |
| `space-2` | 8 | Gap between tags, internal gap in compact control |
| `space-3` | 12 | Gap between items in dense list, icon-button padding |
| `space-4` | 16 | Default internal padding for small cards, gap in balanced density |
| `space-5` | 20 | Padding-x default cards (Aerada) |
| `space-6` | 24 | Gap between rows in Aerada, internal container padding |
| `space-8` | 32 | Margin between sections within a view |
| `space-10` | 40 | Internal padding of modals and sheets |
| `space-12` | 48 | Margin between larger blocks on settings page |
| `space-16` | 64 | Margin top/bottom of hero sections |
| `space-20` | 80 | Padding bottom of the last scroll section (`.ds-scroll`) |

**Tailwind:** maps directly to `theme.spacing` (`p-4`, `gap-6`, `mb-12`).

## Radius

5 stops + a pill. Each stop has a prescription for use. Don't invent intermediate values.

| Token | Value | Use when |
|-------|-------|------------|
| `radius-none` | 0 | Data tables, column headers, any dense grid where radius distracts |
| `radius-xs` | 4px | **Default** for controls: button, input, badge, dropdown menu item |
| `radius-sm` | 8px | List cards (inbox item), kanban card, message bubble |
| `radius-md` | 12px | Larger containers (panel, side-card), smaller modals |
| `radius-lg` | 16px | Modal full-size, large popover, sheet |
| `radius-full` | 9999 | Avatar, pill badge, dot indicator, circular icon-button |

Regra: **go up in radius only when the component is hierarchically "higher"**. Card (8) > Modal (16). Button (4) always smaller than the Card that contains it.

## Border

Hairline was removed in Air density (leave the layout undefined). We maintain:

| Token | Value | Usage |
|-------|-------|-----|
| `border-thin` | `1px solid var(--ds-border)` | **Default** universal — cards, inputs, dividers, separators |
| `border-focus` | `2px solid var(--ds-accent)` | Focus ring (a11y). **Always 2px**, with `outline-offset: 2px` |

Border 4px or larger is prohibited outside of isolated decorative elements (not used in the product).

## Shadow

Shadows in **color-mix with the neutral text color (`rgba(20, 18, 14, X)`)**, not pure black. This preserves the warm tone of the palette.

| Token | Value | Usage |
|-------|-------|-----|
| `shadow-none` | `none` | **Default**. Use whitespace + border. 90% of the components are here. |
| `shadow-sm` | `0 1px 2px 0 rgba(20,18,14,0.04)` | Discreet hover on interactive cards |
| `shadow-md` | `0 4px 12px -2px rgba(20,18,14,0.06), 0 2px 4px -1px rgba(20,18,14,0.04)` | Popover, dropdown, toast |
| `shadow-lg` | `0 12px 32px -6px rgba(20,18,14,0.10), 0 4px 12px -2px rgba(20,18,14,0.06)` | Modal, sheet |
| `shadow-inset` | `inset 0 1px 0 0 rgba(255,255,255,0.04)` | Superior highlight on dark surfaces (subtlety) |

**Anti-pattern:** `0 4px 24px rgba(0,0,0,0.2)`. Pure black with high saturation = generic look.

## Z-index

6 named stops. Never use literals (`z-[9999]`).

| Token | Value | Usage |
|-------|-------|-----|
| `z-base` | 0 | Content |
| `z-raised` | 10 | Sticky headers, floating badges on the list |
| `z-dropdown` | 20 | Select, popover, contextual menu |
| `z-overlay` | 30 | Tooltip |
| `z-modal` | 40 | Dialog, sheet, drawer |
| `z-toast` | 50 | Sonner, global system messages |

## Motion

All transitions use one of the 4 canonical curves + one of the 4 durations. Combinations outside this table are not accepted in PR.

| Token | Duration | Easing | Usage |
|-------|----------|--------|-----|
| `motion-fast` | 120ms | `cubic-bezier(0.2, 0, 0, 1)` | Hover, press, micro-feedback (cor/border) |
| `motion-base` | 200ms | `cubic-bezier(0.25, 0.1, 0.25, 1)` | Default UI (modal fade, color shift) |
| `motion-slow` | 320ms | `cubic-bezier(0.16, 1, 0.3, 1)` | Modal enter, sheet, page-level transition |
| `motion-spring` | 420ms | `cubic-bezier(0.34, 1.56, 0.64, 1)` | Playful (badge pop, drag confirm) — uso parcimonioso |

Detalhes em `07-motion-language.md`.

## How tokens are consumed

Dois caminhos, dependendo do contexto:

### 1. CSS variables (preferred for showcase and global styles)

Definidas em `:root` por `app/design/lib/variant-context.tsx` ou `app/globals.css`. Lidas em CSS comum:

```css
.my-card {
  padding: var(--space-5);
  border-radius: var(--radius-sm);
  border: var(--border-thin);
  box-shadow: var(--shadow-sm);
  transition: background var(--motion-fast);
}
```

### 2. Tailwind classes (preferido em componentes React)

Mapped in the `@theme inline` block of `app/globals.css` to consume the same
CSS vars. (It was `tailwind.config.ts` until Tailwind 4; the file does not exist
more — the token bridge → utility lives in the CSS itself, right below the blocks
`:root` / `[data-theme]`.)

```tsx
<div className="p-5 rounded-sm border border-border shadow-sm transition-colors duration-150 ease-[cubic-bezier(0.2,0,0,1)]">
```

**Rule:** If you need a value that doesn't exist on the scale, first ask if the scale is the problem. Adding new token is OK when justified in PR; using literal value is never.
