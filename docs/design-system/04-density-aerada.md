# 04 — Densidade Aerada

> **Source of truth:** `app/design/lib/tokens.ts` → `DENSITIES.aerada`

## Tokens

```ts
aerada: { rowH: "56px", gap: "24px", padX: "20px", padY: "16px" }
```

| Token | Value | Where to apply |
|-------|-------|-------------|
| `--density-row-h` | 56px | `min-height` of list item (inbox row, kanban list) |
| `--density-gap` | 24px | `gap` between items in list (`.ds-list`) |
| `--density-pad-x` | 20px | Internal horizontal row padding |
| `--density-pad-y` | 16px | Internal vertical row padding |

CSS vars are consumed by list, kanban, and inbox card components. Form components (input, button) **do not** depend on density — they have a fixed height (36px).

## Why Aerated (and not Balanced/Compact)

DeskcommCRM has as its main persona the **attendant who spends 8h/day on the tool**. Important decisions:

1. **Cumulative visual fatigue.** High density (Linear-like, 32px row) is efficient in short sessions; in long sessions, it generates tension and errors. Airy breathes.
2. **It's not banking or spreadsheets.** In e-commerce CRM, extreme precision (seeing 200 lines on a screen) matters less than **comfort and speed on the line you're reading now**.
3. **Generous hit-target.** 56px height allows comfortable clicking with mouse and finger (on tablet), without requiring precision. Reduces misclicks.
4. **Whitespace as hierarchy.** Aerada gives air to the typographic hierarchy (Atkinson Hyperlegible, weights 400/700) to work — no need to truncate everything in 1 line.
5. **Market differentiation.** Most CRMs converge to balanced density (~44px) or compact. Aerada projects operational confidence without urgency.

Comparativo:

| Density | Row | Gap | When would it make sense |
|-----------|-----|-----|----------------------|
| Aired | 56 | 24 | **DeskcommCRM (default)** — prolonged use, service, smooth browsing |
| Balanced | 44 | 16 | Things-like; personal productivity, short sessions |
| Compact | 32 | 8 | Linear-like; heavy keyboard use, engineering navigation |

## When overrider Aerada

Aerada is default **global**. There are specific contexts where density changes:

### 1. Dense data table

Report tables (`/reports/sales`, exports, product lists with 50+ columns) can reduce **vertical** while maintaining Aerada in the horizontal gap decision:

- Row: 44px (not 56)
- Gap entre cells: 0 (border-only)
- Padding-y: 10px (compacta vertical)
- Padding-x: 16px (keeps horizontal breathing)

Same here, **never below 32px row** — loses hit-target.

### 2. Kanban card

Aired makes perfect sense: Request cards have:
- Internal padding: 12px (not 16, because the card is smaller)
- Gap entre lines internas: 8px
- Min-height: free (grows with content)

Don't compress more than that — kanban is for passive reading, not for mass screening.

### 3. Navigation sidebar

Sidebar has its own density (not Aerated):
- Row: 36–40px
- Padding: 8px 10px
- Gap: 2px

Logic: navigation is seen 100% of the time; compressing saves useful height for the canvas.

### 4. Forms and settings

Aerated in the fields:
- Input height: 36px (not 56 — input doesn't need the same comfort as clickable list row)
- Spacing between fields: `space-5` (20px)
- Spacing between groups: `space-8` (32px)

## What Aerada is NOT

❌ **Not exact Notion.** Notion has much larger padding in containers (32px+) and aerated lines especially in prose. DeskcommCRM applies Aerada to operational components (inbox, kanban) and uses space-5/6 in containers.

❌ **It's not "everything big".** Buttons, inputs, badges maintain proportional height (36, 22, etc.). Aerada is about **clickable rows in lists**, not everything.

❌ **Not wasteful.** Whitespace is calibrated for hierarchy. Adding more doesn't make it better.

## Mobile and tablet

- **Tablet (≥ 768px):** Aerated remains full. Row 56 is comfortable to touch.
- **Phone (< 768px):** Aerada vira **touch-target compliant**:
  - Row: 56px (keeps — already 44px+ compliant)
  - Gap: 12px (reduces from 24, which turns into small vertical waste)
  - Padding-x: 16px (reduz de 20)
  - Padding-y: 14px (reduz de 16)

DeskcommCRM v1.0 prioritizes desktop/tablet. Phone is "view-only mode" (attendant does not fully operate on phone).

## How to consume

```css
.ds-list-item {
  min-height: var(--density-row-h);           /* 56px */
  padding: var(--density-pad-y) var(--density-pad-x);  /* 16px 20px */
}
.ds-list { gap: var(--density-gap); }         /* 24px */
```

```tsx
// Em Tailwind (mapeado)
<div className="min-h-row-aerada py-4 px-5">
<ul className="flex flex-col gap-6">
```

For overrider in specific context (dense table):

```tsx
<table className="density-table">  {/* sobrescreve --density-row-h: 44px */}
```
