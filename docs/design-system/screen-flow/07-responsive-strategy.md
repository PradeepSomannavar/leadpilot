---
title: Responsive Strategy
parent: README.md
fonte: Sub-PRD 04 §3.10 + design-system base
version: 0.1
date: 2026-04-28
---

# 07 — Responsive Strategy

> How each surface responds to each breakpoint. **The attendant on the cell phone is a first class surface**: the app installed is the PWA of the same Next.js, on the same routes `/app` ([ADR-0006](../../adr/0006-app-no-celular-e-a-pwa-do-mesmo-next.md)). Heavy configuration remains designed for the large screen, but never locked on the cell phone.
>
> *Until 10/20/2026 this line said that mobile was not the focus and that the cell phone would only be read/quick response on some screens. ADR-0006 changed this premise; The principles below continue to apply.*

## Canonical breakpoints

| Token | Width | Primary use |
| --------- | ----------- | ------------------------------------------------------------------------------------------------------------ |
| `desktop` | ≥1280px | **default** — optimized design |
| `laptop` | 1024–1279px | accepted without serious degradation |
| `tablet` | 768–1023px | "stacked" — layouts change |
| `mobile` | 360–767px | cell phone attendant (app installed): provides end-to-end service; adapted heavy configuration, never blocked |

Tailwind: `lg:` ≥1024, `xl:` ≥1280, `2xl:` ≥1536. For your own cutoff point
tablet, declare `--breakpoint-<nome>` on `@theme inline` of `app/globals.css`
(in Tailwind 4 there is no longer `screens` in JS config).

## Principles

1. **Desktop-first** in Tailwind (default classes are desktop; overwritten via `max-md:` etc) — inverted from default Tailwind by conviction; reflects actual usage.
2. **`100dvh` instead of `100vh`** whenever full height (Safari iOS — Sub-PRD 04 §3.10).
3. **`safe-area-inset-bottom`** in any composer or bottom-bar (notch).
4. **Tap targets ≥44×44px** on mobile (Apple HIG); ≥40px on touch laptop.
5. **Drag-drop not supported on mobile** in MVP — Kanban becomes read-only with tap-menu to move.
6. **Cross-tenant features (super-admin) do not optimize for mobile** — BPO operation always assumes desktop.

### What of these principles is IN CODE

This document is dated 04/28/2026 and has spent most of its life being intended: in
10/05/2026 principles 2 and 3 had **zero** occurrences in the repository. A
delivery of that date implemented them. As a document number ages and
command no, each line below comes with the way to reconfirm:

| # | Status | How to reconfirm |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| 1 | **Not met, and the code disagrees with the paper.** The actual default is mobile-first (`sm:`/`md:` overriding the default); `max-md:` appears in a handful of places | `grep -rlE '\b(sm\|md\|lg):' app components \| wc -l` vs `grep -rl 'max-md:' app components \| wc -l` |
| 2 | Complied with CASCA (`<body>`, `AppShell`, `Sidebar`) and fixed height screens. Loose screens still use `vh` | `grep -rn 'h-screen\|100vh' app components --include='*.tsx'` |
| 3 | Fulfilled by the contract of `lib/ui/rodape-ocupado.tsx` and the `viewportFit: "cover"` of `app/layout.tsx` — **without that key, `env(safe-area-inset-*)` returns zero and the CSS is written without effect** | `grep -rn 'safe-area-inset' app components lib` |
| 4 | Fulfilled on the shell and on the four cell surfaces. Measurement per screen, with a list of what is left and why, at `evidence/mobile-almost-native-20261005/LEIA.md` | `pnpm playwright test tests/e2e/celular-cabe-na-tela.spec.ts` |
| 5 | **NOT fulfilled, by decision** — see below | `grep -rn 'hello-pangea' components/kanban` |
| 6 | Fulfilled: `/admin/**` was outside the scope of delivery | — |

**Because principle 5 was not fulfilled.** He orders the drag to be turned off in the
cell phone and put a "Move to…" in place. The menu exists (`BulkActionBar`), but
it reached him through the card's selection box — which was `opacity-0
group-hover:opacity-100`, and **on touch the hover never happens**. Turn off the
drag before fixing this would close the only way to move a card in the
cell phone. The box now appears at `pointer-coarse`, and the dragging continues
ligado: the library already requires a long press to start it, so it doesn't compete
the scroll gesture. Turning it off is now an available choice, no longer mandatory.

**Principle 4 of the Universal Rules (`@media (hover: hover)`) is fulfilled by
framework, not by us.** Tailwind 4 defines variant `hover` as `&:hover`
inside `@media (hover: hover)` — checked from the package source. Write to
Keeping it handy would be repeating what already happens.

## Per surface

### Inbox (Sub-PRD 04 §3.6)

| Breakpoint | Layout | Behavior |
| ---------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| desktop | 3 columns: 320px / fluid / 360px | draggable divider; everything visible simultaneously |
| laptop | 3 columns: 280px / fluid / 320px | light compression; without losing feature |
| tablet | 2 routes: `/app/inbox` (list) and `/app/inbox/[id]` (thread + drawer side panel) | click on the conversation navigate; back arrow back to list |
| mobile | 2 routes identical to the tablet | side panel becomes **bottom sheet** (preferred decision by Sub-PRD 04 §9 entry 7); `<CRMSidePanel>` opened via FAB or swipe-up |

**UX decision**: side panel on mobile becomes **bottom sheet** with 3 stops (peek 80px / half 50% / full 100dvh) — better than a side drawer to preserve thread context.

### Kanban (Sub-PRD 04 §3.1)

| Breakpoint | Layout | Behavior |
| ---------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| desktop | side-by-side columns, horizontal scroll if >5 stages | fluid drag-drop |
| laptop | ditto, possibly 1 less visible column | natural horizontal scroll |
| tablet | horizontal scroll with column snap | tap on card opens detail; long-press → menu "Move to…" |
| mobile | **horizontal swipe with snap** — the second of the two options provided | drag-drop remains on (see principle 5 above); also move via the selection tap-menu |

> **Built on 10/05/2026, and was the second option in the line above.** The column
> becomes `85vw` with `snap-center`, and the board gains `snap-x snap-mandatory`
> below `md`. With the fixed 320px from before, on a 360px screen the column
> occupied 89% of the width and the following appeared as a slice of a few pixels:
> the frame looked cropped instead of scrollable. The vertical stacked list was
> discarded because it erases the pipeline metaphor — steps side by side is what
> makes a painting a painting.

### Customer 360 (`/app/contacts/[id]`)

| Breakpoint | Layout |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------- |
| desktop | 2 columns: full-width header; then 60% timeline + 40% sidebar (orders, conversations, consent) |
| laptop | ditto |
| tablet | 1 stacked column; sidebar becomes an accordion below the timeline |
| mobile | bottom sheet for Customer 360 when opened from inbox; dedicated route `/app/contacts/[id]` is full page stacked |

### Pipelines list / settings

| Breakpoint | Layout |
| ---------------- | --------------------------------------------------------------------- |
| desktop/laptop | full table with all columns |
| tablet | critical columns (name, vocabulary, leads count); remainder in expand row |
| mobile | stacked cards (1 pipeline per card) |

### Audit log

| Breakpoint | Layout |
| ---------------- | --------------------------------------------------------------- |
| desktop/laptop | table with side filters |
| tablet | filters become collapsible top-bar; table with horizontal scroll |
| mobile | card list (1 entry per card); detail full-screen |

### LGPD requests

| Breakpoint | Layout |
| ---------------- | ------------------------------------------------- |
| desktop/laptop | list + optional detail side-by-side (split view) |
| tablet/mobile | route-by-route navigation; detail full screen |

### Super-admin (`/admin/*`)

**Mobile**: Intentionally degraded. Shows amber banner: "Platform optimized for desktop. Some actions are disabled." — operator knows he needs a laptop for serious screening.

| Breakpoint | Behavior |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| desktop/laptop | full feature |
| tablet | layouts collapse but operation possible |
| mobile | **read-only**: dashboard, alerts, lists; blocking destructive mutations (create tenant, impersonate, reassign batch); cross-tenant inbox works like normal inbox |

### Onboarding

| Breakpoint | Behavior |
| ---------------- | ---------------------------------------------------- |
| desktop/laptop | wizard 50% width centered; sidebar with stepper |
| tablet | wizard 80% width; stepper top bar |
| mobile | full-width wizard; stepper collapses in "Step 2 of 5" |

QR code to connect-whatsapp on mobile: fixed size 280×280 and instruction "open WhatsApp on another cell phone" — does not connect to itself.

## Specific components

### `<ComposerBar>` (Sub-PRD 04 §3.6)

- Desktop: textarea auto-resize 1–6 lines; inline toolbar (paperclip, emoji, send, quick-replies)
- Tablet/Mobile: textarea 1–4 lines; reduced toolbar; emoji picker in bottom sheet
- `safe-area-inset-bottom` always
- Not covered by virtual keyboard: use `position: sticky` + manual thread scroll

### `<KanbanCard>`

- Desktop: 280–320px wide, all info visible
- Tablet: 240px
- Mobile: 100% width in vertical list OR 85vw with snap in horizontal swipe

### `<CRMSidePanel>`

- Desktop: 360px fixed
- Tablet: 70vw side drawer
- Mobile: bottom sheet 3-stops

### Toasts/Notifications

- Desktop: bottom-right, max 3 visible
- Mobile: bottom-center, full-width with `safe-area-inset-bottom`

### Modal/Dialog

- Desktop: centered, max-width 560px
- Tablet/Mobile: full-screen modal with header back arrow

## Universal rules

1. **Images in messages** always `max-width: 100%`, maintaining aspect ratio
2. **Media preview** clickable → full-screen lightbox
3. **Focus visible** always (`focus-visible:ring-2 ring-sage-500`)
4. **Hover states** only with `@media (hover: hover)` (not on touch)
5. **Keyboard shortcuts** invisible on mobile (not confusing)

## Mandatory visual tests

- iPhone 14 Safari (mobile reference)
- iPad Air Safari (reference tablet)
- MacBook Air 13" Chrome (reference laptop)
- 27" Chrome desktop (reference desktop)
- Pixel 7 Chrome (Android touch reference)

Captures of each surface at each breakpoint go to Storybook (Phase 1.5).
