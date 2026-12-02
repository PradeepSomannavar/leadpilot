# 06 — Components

> **Source of truth:** `components/ui/*` (custom shadcn), `app/design/showcase.css` (`.ds-*` canonicals).

Complete inventory of DeskcommCRM UI components. Each has finite variants, named states, and usage rules. No fork, no loose custom-CSS: if a component needs a new variant, it goes here.

## Shadcn components installed

Location: `components/ui/`. The 14 installed (see `ls components/ui/`):

`avatar` · `badge` · `button` · `card` · `dialog` · `dropdown-menu` · `input` · `label` · `scroll-area` · `separator` · `sheet` · `skeleton` · `sonner` · `tabs` · `textarea`

Next planned additions (not installed yet): `tooltip`, `select`, `command`, `popover`, `toggle`, `progress`. When they arrive, update this doc.

---

## Button

5 variants × 4 states. Fixed height 36px (does not scale with density).

| Variant | bg | fg | Border | Usage |
|---------|----|----|--------|-----|
| `primary` | `accent` | `accent-fg` | none | Main view action (1 per context, ideally) |
| `secondary` | `surface-elevated` | `text` | `border` | Secondary action next to the primary |
| `ghost` | transparent | `text` | none | Toolbar actions, icons with subtle hover |
| `destructive` | `error` | `#fff` | none | Delete, permanently cancel, irreversible actions |
| `link` | transparent | `accent` | none | Inline in text, textual navigation |

States: `default`, `hover`, `active`, `disabled`, `focus-visible`. Focus always uses `outline: 2px solid var(--ds-accent)` with `outline-offset: 2px`.

```tsx
<Button variant="primary">Salvar</Button>
<Button variant="secondary"><Plus size={16} aria-hidden /> Nova conversa</Button>
<Button variant="destructive">Apagar conversa</Button>
```

**Composition rule:** right primary in pairs (Save/Cancel), with Cancel as `ghost` (not `secondary`).

---

## Input

Altura 36px. Border `border-thin` default, `border-focus` 2px no focus.

| Variant/state | Como ativar | Visual |
|---------------|-------------|--------|
| `default` | — | border `border`, bg `bg` |
| `with-icon` | `<Input leadingIcon={<MagnifyingGlass/>}/>` | Padding-left 36px, icon inserted |
| `error` | `aria-invalid="true"` | border `error`, focus ring `error/18%` |
| `disabled` | `disabled` | opacity 0.55, cursor not-allowed |
| `focus` | tab/click | border `accent`, box-shadow `0 0 0 3px var(--ds-accent-soft)` |

Search input uses the same Input with `type="search"` + leading `MagnifyingGlass`. There is no separate `<SearchInput>`.

---

## Card

3 variants. Always about `surface` (white in light, `#1d1c17` in dark).

| Variant | Border | Hover | Usage |
|---------|--------|-------|-----|
| `data` | `1px solid border` | none | Static Containers (Customer Summary, Stats Dashboard) |
| `interactive` | `1px solid border` | `border-accent` + `translateY(-1px)` + `shadow-sm` | Clickable cards (kanban, dashboard tile) |
| `elevated` | none | none | Cards sobre fundos coloridos, modals internos |

Canonical internal composition:

```tsx
<Card>
  <CardHeader>
    <CardTitle>Pedido #12.443</CardTitle>          {/* h3 / 16px / 700 */}
    <CardActions><Button variant="ghost" /></CardActions>
  </CardHeader>
  <CardBody>...</CardBody>
  <CardFooter>...</CardFooter>
</Card>
```

Padding: `space-5` (20px) em Aerada. Radius: `radius-md` (12px).

---

## Badge

6 semantic variants. Pill shape (`radius-full`), height 22px, font-size 11.5–12px.

| Variant | bg | fg | Uso |
|---------|----|----|-----|
| `neutral` | `surface-elevated` | `text-muted` | Generic tag, default status |
| `accent` | `accent-soft` (`#e4ebe0`) | `accent` | Highlight non-semantic, "new" |
| `success` | `success/14%` | `success` | Solved, Paid, Delivered |
| `warning` | `warning/14%` | `warning` | SLA next, Waiting |
| `error` | `error/14%` | `error` | Expired, Failed, Canceled |
| `info` | `info/14%` | `info` | Under review, Internal comment |

Supports dot (`<Badge variant="success" dot>Online</Badge>`) and leading icon (`<Badge variant="warning"><Warning size={12} /> SLA</Badge>`).

---

## Avatar

4 sizes + group.

| Size | px | Usage |
|---------|----|----|
| `sm` | 24 | Inline em row densa |
| `md` | 32 | **Default** — list item, comments |
| `lg` | 44 | Profile header, side-panel |
| `xl` | 64 | Customer Page Hero |

Fallback: initials (2 chars max), font-weight 600. Bg `accent-soft`, fg `accent`. Border `1px border` to separate it from the background.

Status indicator opcional (`<Avatar status="online" />`): dot 10px no canto inferior-direito, cor `success`/`warning`/`text-muted`.

Group: `<AvatarGroup>` applies `margin-left: -8px` to all except the first, creating overlap.

---

## Tabs

Underline-style (not pill, not box). Active = `accent` text + `border-bottom-color: accent` (2px).

```tsx
<Tabs defaultValue="open">
  <TabsList>
    <TabsTrigger value="open">Abertas <Badge>42</Badge></TabsTrigger>
    <TabsTrigger value="closed">Resolvidas</TabsTrigger>
  </TabsList>
  <TabsContent value="open">...</TabsContent>
</Tabs>
```

Padding 10px 16px per tab. Hover: `text` (exits muted). Border-bottom from TabsList to `border-thin` to create the "ruler".

---

## Dialog (Modal)

Max-width 440px (default) ou 640px (`size="lg"`). Radius `lg` (16px). Backdrop `text/35%`. Animation: `fade-in` 200ms + `translateY(8px) scale(0.985) → 1` 320ms ease-spring.

Estrutura:

```tsx
<Dialog>
  <DialogTrigger asChild><Button>Abrir</Button></DialogTrigger>
  <DialogContent>
    <DialogHeader>
      <DialogTitle>Apagar conversa?</DialogTitle>
      <DialogDescription>Essa ação não pode ser desfeita.</DialogDescription>
    </DialogHeader>
    <DialogFooter>
      <Button variant="ghost">Cancelar</Button>
      <Button variant="destructive">Apagar</Button>
    </DialogFooter>
  </DialogContent>
</Dialog>
```

---

## Sheet

Side drawer. Default: right side, 480px wide. Animation: slide-in 320ms ease-spring. Use for:
- Customer 360 (CRMSidePanel detail)
- Advanced filters
- Quick editing without losing list context

If the interaction has more than 1 step or requires full focus → use Dialog.

---

## Tooltip *(not installed, next)*

When entering: dark style on light (text bg, fg bg-color). Delay 250ms. Font 11.5px. Don't use it for long text (>40 chars) — it becomes `Popover`.

---

## Toast (Sonner)

Wrapper over `sonner`. Position: top-right (top right corner). Animation slide-in 320ms ease-spring.

| Type | Color | Icon | Duration |
|------|-----|-------|---------|
| `success` | `success` | `CheckCircle` | 4s |
| `error` | `error` | `WarningOctagon` | 6s (more time to read) |
| `info` | `info` | `Info` | 4s |
| `loading` | `text-muted` | `CircleNotch` (spin) | persistent until resolved |

Action button opcional (Desfazer): `<Toast action={{ label: 'Desfazer', onClick: ... }} />`.

---

## Skeleton

Bg shimmer linear-gradient `surface-elevated → accent-soft → surface-elevated`, animation 1.6s linear infinite. Radius `xs` by default, or matching the component it replaces.

```tsx
<Skeleton className="h-4 w-32" />              {/* texto */}
<Skeleton className="h-9 w-24 rounded-xs" />   {/* botão */}
<Skeleton className="h-12 w-12 rounded-full" />{/* avatar */}
```

---

## Dropdown Menu

Radix dropdown. Bg `surface`, border `border-thin`, radius `sm`, shadow `md`. Items: padding 8px 12px, hover `accent-soft`, `accent` color em active.

Suporta separator (`<DropdownMenuSeparator>`), label (`<DropdownMenuLabel>`), submenu, checkbox e radio items.

---

## ScrollArea

Wrapper around Radix ScrollArea. ALWAYS use for long lists (inbox, kanban columns). Custom scrollbar: 6px wide, thumb in `border` color, hover `text-muted`.

---

## Separator

`1px solid border`, adaptive vertical margin (use in containers, not global). Vertical and horizontal available.

---

# Componentes custom DeskcommCRM

Product specific components. Detailed specification in **Spec 04 §6** (`docs/specs/04-presentation.md`); summary below.

## ConversationItem

Inbox list item. Composes Avatar + body (title/preview) + meta (timestamp + SLA badge).

```tsx
<ConversationItem
  conversation={conv}
  onSelect={onSelect}
  selected={isSelected}
/>
```

Estados: `default`, `unread` (peso 700 no title + dot accent), `selected` (bg `accent-soft`), `slaWarning` (badge warning), `slaExpired` (badge error). Truncate em title e preview.

## ChatThread

Message thread container. ScrollArea inside, sticky header with Avatar + name + status, footer with Composer.

## MessageBubble

Message bubble. 2 directions (`in` / `out`) + ack states.

| Direction | bg | fg | Radius |
|---------|----|----|--------|
| `in` (cliente) | `surface-elevated` | `text` | `12px` (corner inferior-esquerdo `4px`) |
| `out` (atendente) | `accent` | `accent-fg` | `12px` (corner inferior-direito `4px`) |

Max-width 70% do thread. Footer interno: timestamp tabular + ack icon (`Check`/`Checks`).

## KanbanCard (Pedido)

Draggable card (`cursor: grab`). Composition: title (Request #) + value (mono) + tags row + footer (owner Avatar + due date).

Hover: `border-accent` + `translateY(-1px)` + `shadow-sm`. Drag state: `cursor: grabbing`, `shadow-lg`, `rotate(1deg)` (sutil).

## CRMSidePanel (Customer 360)

Side sheet with complete customer information. Sections: Large avatar + name + status, Contact info, Metrics (LTV, no. orders), Recent conversations, Recent orders, Tags.

## StatusPill

Specialized Badge variant for conversation/order status. Always with dot leading. Colors mapped by state:

- `aberta` → neutral
- `respondendo` → info
- `aguardando` → warning
- `resolvida` → success
- `cancelada` → text-muted (no color)

## OwnerAvatar

Avatar (sm/md) with tooltip showing owner's name. Supports "unassigned" (`UserCircle` icon in text-muted). Click opens reassign dropdown.

## TagPill

Specialized badge for free tags (VIP customer, free shipping, etc.). Default neutral color; user can choose from restricted palette (5 stops of greige + accent). Supports close button (`X` 12px) in editable mode.

---

# Composition rules

1. **Card encapsulates a logical unit.** Never nest Card within Card. If you need an internal section, use `Separator` or `CardSection`.
2. **Header > Body > Footer.** Always in that order on Card and Dialog. Actions are in Header (right corner) or Footer (right alignment).
3. **Primary button is rare.** 1 per view, ideally 1 per section. If there are 3 primary buttons visible, rethink hierarchy.
4. **Badge does not compete with text.** Use a maximum of 2 adjacent badges; if more, it becomes a vertical list.
5. **Modal doesn't call Modal.** If a Dialog needs to open another Dialog, rethink the flow (it's probably Sheet → Dialog or wizard).
6. **Tooltip never contains action.** Tooltip is read-only information. If you need action, it's Popover.
