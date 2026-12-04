# 05 — Iconografia Phosphor

> **Source of truth:** `@phosphor-icons/react`, peso default `duotone`.

## Why Phosphor

DeskcommCRM's canonical iconography is **Phosphor Icons** with **duotone** weight as default, **regular** as secondary.

Reasons:

- **Market differentiation.** ~80% of CRMs today's SaaS use Lucide (Feather fork). Lucide is correct and neutral, but predictable. Phosphor diverges without the cost of quality — on the contrary, it is more expressive.
- **Duotone has visual weight without noise.** The secondary layer (fill ~20% opacity) gives presence without competing with the text. Regular is for contexts where duotone would be excessive (dense sidebar).
- **5 weights available.** `thin`, `light`, `regular`, `bold`, `duotone`, `fill`. Allows hierarchy within the same set without changing families.
- **Large, consistent coverage.** ~9000 icons. Covers all product domains (chat, commerce, data, AI, management).
- **Humanistic family.** Soft curves suit Atkinson Hyperlegible. Lucide is more geometric, Heroicons is more "clean SaaS"; Phosphor fits into soft-tech.

## Installation

```bash
pnpm add @phosphor-icons/react
```

```tsx
import { ChatCircle, Kanban, UserCircle } from "@phosphor-icons/react";

<ChatCircle weight="duotone" size={20} />
```

## Canonical sizes

Four sizes. Don't invent intermediaries.

| Tamanho | px | Uso |
|---------|----|----|
| `xs` | 16 | Inline in text (paragraph, badge), trailing in link |
| `sm` | 20 | Sidebar nav, toolbar action, leading in button |
| `md` | 24 | **Default UI** — header actions, list-item leading, empty-state primary |
| `lg` | 32 | Hero, large empty state, feature card |

Above 32 → use illustration, not icon.

## Cor

Icons consume `currentColor` or specific variables. **Never** hardcoded color.

```tsx
// Default — herda do parent
<MagnifyingGlass className="text-text-muted" weight="duotone" />

// Em estado ativo (link active, primary button)
<ArrowRight className="text-accent" weight="bold" />

// Decorativo dentro de badge colorido
<CheckCircle className="text-success" weight="duotone" />
```

CSS:

```css
.icon-default { color: var(--ds-text-muted); }
.icon-accent  { color: var(--ds-accent); }
.icon-on-bg   { color: var(--ds-accent-fg); }  /* sobre bg accent */
```

**Duotone:** secondary weight (fill) automatically uses `currentColor` at reduced opacity. There is no extra config.

## Canonical mapping — function → icon

Use **these icons** for these functions. If it's not on the list and doesn't seem to have an obvious one, open RFC before choosing.

### Main navigation

| Function | Phosphor icon | Notes |
|--------|----------------|-------|
| Inbox / conversations | `ChatCircle` | duotone, home default |
| Kanban / orders | `Kanban` | duotone |
| Customers / CRM | `UsersThree` | duotone — don't use `User` solo |
| Catalog / products | `ShoppingBag` | duotone |
| Reports / analytics | `ChartLine` | duotone (not `ChartBar`) |
| Settings | `Gear` | regular (not duotone — less formal) |
| Notifications | `Bell` | duotone, with badge if pending |

### Actions

| Function | Icon | Notes |
|--------|-------|-------|
| Search | `MagnifyingGlass` | regular |
| Add/Create | `Plus` | bold (weight compensates for small size) |
| Edit | `PencilSimple` | regular (not `Pencil` — has textures) |
| Delete | `Trash` | regular, with color `error` in destructive actions |
| More options | `DotsThree` | regular |
| Filter | `Funnel` | regular |
| Sort | `ArrowsDownUp` | regular |
| Assign / owner | `UserCircle` | duotone |
| Tag / label | `Tag` | regular |
| Close / dismiss | `X` | regular |
| Back | `ArrowLeft` | regular |
| Next | `ArrowRight` | regular or bold in CTA |
| Expand | `CaretDown` | regular |
| Mark as resolved | `CheckCircle` | duotone, color `success` |
| Reopen conversation | `ArrowCounterClockwise` | regular |

### Status and status

| Function | Icon | Notes |
|--------|-------|-------|
| Success / OK | `CheckCircle` | duotone, color `success` |
| Notice | `Warning` | duotone, color `warning` (not `WarningCircle` — different look) |
| Error / urgent | `WarningOctagon` | duotone, color `error` |
| Info / tip | `Info` | duotone, color `info` |
| Loading | `CircleNotch` (with spin) | regular |
| Skeleton placeholder | no icon | use `<Skeleton>` shadcn |

### Messages (chat)

| Function | Icon | Notes |
|--------|-------|-------|
| Attach file | `Paperclip` | regular |
| Image | `Image` | regular |
| Audio | `Microphone` | regular |
| Send | `PaperPlaneRight` | bold |
| Emoji | `Smiley` | regular |
| Template/shortcut | `Lightning` | duotone (operational use, **do not use for AI**) |
| Ack: sent | `Check` | regular, text-muted |
| Ack: delivered | `Checks` | regular, text-muted |
| Ack: read | `Checks` | regular, text-accent (color to differentiate) |

### AI / automation

| Function | Icon | Notes |
|--------|-------|-------|
| AI responding | `Brain` or `Sparkle` | duotone — **`Sparkle` only** if the tone is "creative suggestion"; `Brain` for "processing" |
| Auto-suggest | `MagicWand` | duotone (rare) |

> ⚠️ **Do not use `Lightning` for AI.** Lightning is reserved for the attendant's "shortcuts/templates". Switching creates ambiguity.

### Commerce

| Function | Icon | Notes |
|--------|-------|-------|
| Pedido / sacola | `ShoppingBag` | duotone |
| Pagamento | `CreditCard` | duotone |
| Frete / envio | `Truck` | duotone |
| Unique product | `Package` | regular |
| Cupom / desconto | `TicketDiscount` | duotone |

## When NOT to use icon

- **In purely verbal label** where the text is clearer. Ex: button `Salvar` does not need an icon; `Marcar como resolvido` needs `CheckCircle` because the text is long.
- **In states where the color already communicates.** Badge `success` green with "Paid" text does not need an icon — saves space.
- **In redundant icon.** Do not place `MagnifyingGlass` before an input with a "Search conversations" placeholder.
- **Pure decoration.** Every icon instance must have a function (affordance, status, navigation).

## Acessibilidade

```tsx
// Ícone que é a única affordance (icon-only button)
<button aria-label="Apagar conversa">
  <Trash size={20} weight="regular" />
</button>

// Ícone decorativo ao lado de texto (texto já comunica)
<button>
  <Plus size={16} weight="bold" aria-hidden="true" />
  <span>Nova conversa</span>
</button>

// Ícone de status com label
<span role="status">
  <CheckCircle size={16} weight="duotone" className="text-success" aria-hidden="true" />
  <span>Resolvido</span>
</span>
```

**Regras:**
- Icon-only button → `aria-label` required.
- Icon + text → `aria-hidden="true"` on icon.
- Status icon → or role/aria-label, or adjacent text always present (even if sr-only).
- Phosphor renders as `<svg>`, so it is already tractable by screen readers according to attrs.
