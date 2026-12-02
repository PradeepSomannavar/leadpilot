# 03 — Tipografia

> **Source of truth:** `app/design/lib/fonts.ts` (`atkinson`, `plexMono`), `app/design/lib/tokens.ts` → `TYPOS.atkinson`

## Why Atkinson Hyperreadable

DeskcommCRM's display + body font is **Atkinson Hyperlegible**, created by the Braille Institute in 2020 with a single objective: **maximize the distinction between similar characters** for users with low vision.

Reasons for choice:

- **Accessibility-first.** `0` vs `O`, `1` vs `l` vs `I`, `rn` vs `m`, `B` vs `8` — all disambiguated by design. Critical in CRM where order number (`#01430`) and customer code (`Bl0OO1`) need to be read unambiguously.
- **Humanistic, not geometric.** Slightly open curves, non-mechanical terminals. Differentiated from the Inter/Geist pair (geometric, dominant in current SaaS).
- **High baseline, generous x-height.** Comfortable at 12–13px, which is where 80% of the operational UI (timestamps, helpers, table data) happens.
- **Anti-generic.** Almost no one in SaaS CRM uses Atkinson. It diverges without the cost of readability — on the contrary, it wins.
- **Same display + body family.** Reduces cognition in the hierarchy: what changes is weight and size, not type. Combines with Aerada (the hierarchy comes from whitespace).

The secondary source for **monospaced data** is **IBM Plex Mono** — chosen because it has the same humanistic sensibility (it belongs to IBM's Plex family) without falling into JetBrains Mono (developer-tools saturation) or Fira Code (ligatures that confuse the UI).

## Stack completo

```css
--ds-font-display: var(--font-atkinson), ui-sans-serif, system-ui, sans-serif;
--ds-font-body:    var(--font-atkinson), ui-sans-serif, system-ui, sans-serif;
--ds-font-mono:    var(--font-plex-mono), ui-monospace, "SF Mono", Menlo, monospace;
```

`var(--font-atkinson)` is injected by `next/font/google` via `app/design/lib/fonts.ts`.

**Available weights** (Atkinson):
- 400 — body, default UI
- 700 — bold, headings, emphasis

Italics available in both. There is no 500/600 — when you need "semibold", use 700 with a smaller size, or accept that 400 weight is the bodysuit.

**Available weights** (IBM Plex Mono):
- 400 — default mono
- 500 — mono emphasis (rare)

## Typographic scale

Modular ratio: **1,250 (minor third)**, with manual adjustments in a few stops to align pixel-grid.

| Token | Tamanho | Line-height | Peso | Tracking | Uso |
|-------|---------|-------------|------|----------|-----|
| `display-xl` | 48px | 56px | 700 | -1% | Very rare hero (welcome page) |
| `display-lg` | 36px | 44px | 700 | -0.5% | Feature page hero, marketing-style |
| `display-md` | 28px | 36px | 700 | 0 | Header de view (`Inbox`, `Kanban`) |
| `display-sm` | 24px | 32px | 700 | 0 | Section header on dense page |
| `h1` | 20px | 28px | 700 | 0 | Large card titles, modal title |
| `h2` | 18px | 24px | 700 | 0 | Subtitle, column header |
| `h3` | 16px | 22px | 700 | 0 | Card title, group label em form |
| `body-lg` | 16px | 24px | 400 | 0 | Prose body (description, comment) |
| `body` | 14px | 20px | 400 | 0 | **Default UI** — labels, button copy, list item |
| `body-sm` | 13px | 18px | 400 | 0 | Helper, message preview in inbox, secondary text |
| `caption` | 12px | 16px | 400 | 0.5% | Timestamp, badge label, microcopy |
| `mono-data` | 13px | 18px | 400 | 0 | **IBM Plex Mono** — IDs, valores, datas tabulares |

**Rules of use:**

- Don't invent intermediate sizes. If 14 and 16 don't fit, rethink the layout.
- `tracking` (letter-spacing) only at the extremes of the scale: negative in the display (compress), positive in the caption (readability).
- **Line-height never below 1.4** in prose (`body-lg`, `body`). Compact UI can go up to 1.35 (caption).

## Numerais

Atkinson Hyperlegible suporta **tabular nums** via `font-feature-settings`. Aplicado obrigatoriamente em:

```css
.tabular {
  font-variant-numeric: tabular-nums;
}
```

**When using tabular-nums (equal width per digit):**
- IDs order (`#12.443`)
- Prices (`R$ 247,90`)
- Dates and times (`14:32`, `28/04`)
- Counters in columns (`Pedidos: 1.247`)
- Any number in table or aligned list

**When keeping proportional (default):**
- Numbers in prose (`Você tem 3 conversas pendentes`)
- Small numbers isolated among text

In IBM Plex Mono, tabular is already native (all mono is tabular).

## Italics

Italics have **semantic use**, not decorative:

✅ Yes — quote literal text (`A cliente disse: "ainda não chegou"`)
✅ Yes — technical term on first occurrence
✅ Yes — explanatory placeholder (`exemplo: nome do produto`)

❌ No — highlight words to “give charm”
❌ No — in headings (never)
❌ No — in button microcopy

## Hierarchy in real UI

Canonical example: **inbox item**.

```tsx
<div className="ds-list-item">
  <Avatar />
  <div className="body">
    <span className="title">João Silva — Pedido #12.443</span>          {/* body, weight 700 implicit via .title */}
    <span className="preview">"Olá, ainda não recebi rastreio…"</span>  {/* body-sm, text-muted */}
  </div>
  <div className="meta">
    <span className="ts tabular">14:32</span>                            {/* caption, tabular, mono opcional */}
    <Badge variant="success">Resolvido</Badge>                           {/* caption peso 500 */}
  </div>
</div>
```

Detalhes a observar:
- The person's name and the order ID coexist on the same line because hierarchy is given by `weight` + `text-muted`, not by different size.
- ID `#12.443` is in sans (Atkinson) with `font-variant-numeric: tabular-nums` because it is a short inline number; when it becomes a table column, it becomes `mono-data` (Plex Mono).
- Timestamp in `caption` + `tabular` to vertically align between rows.

Another example: **view header**.

```tsx
<header>
  <h1 className="display-md">Inbox</h1>                {/* 28px / 700 */}
  <p className="body-sm text-muted">42 conversas abertas · 3 vencendo SLA</p>
</header>
```

## Acessibilidade

- **Minimum size:** 12px (`caption`). Below that, only icons with `aria-label`.
- **Minimum line-height:** 1.4 in prose, 1.35 in compact UI.
- **Tracking:** already calibrated by scale. Do not overwrite for no reason (readable or marketing).
- **Minimum reading weight:** 400 always. Light (300) doesn't exist on the scale — Atkinson doesn't have 300 loaded.
- **Visual focus:** text in `text-muted` (`#5d594f` light / `#8e8b7f` dark) only for UI 14px+; never apply long prose.
- **Truncate:** always with `text-overflow: ellipsis` + `white-space: nowrap` + `min-width: 0`. Tooltip with full text on hover (`<Tooltip>` shadcn).

## How to consume in code

```tsx
// Tailwind (mapeado no `@theme inline` de app/globals.css)
<h1 className="text-display-md font-bold tracking-tight">Inbox</h1>
<p className="text-body-sm text-muted">42 abertas</p>
<span className="font-mono text-mono-data tabular-nums">#12.443</span>

// CSS direto (showcase ou estilos globais)
.title { font-family: var(--ds-font-display); font-size: 28px; line-height: 36px; font-weight: 700; }
.id    { font-family: var(--ds-font-mono);    font-size: 13px; line-height: 18px; font-variant-numeric: tabular-nums; }
```
