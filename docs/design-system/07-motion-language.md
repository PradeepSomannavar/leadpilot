# 07 — Motion Language

> **Source of truth:** `app/globals.css` (tokens in `:root`, keyframes `ds-*` in
> end of file). The showcase (`app/design/lib/tokens.ts` → `MOTION`,
> `app/design/showcase.css`) was the source until 10/05/2026, when the movement was
> promoted for the product — it remains the showcase, not what the customer runs.

## What of this document is IN CODE

On 10/05/2026 the product had **one** animation (`deskcomm-card-pulse`), **one**
transition (`.agenda-coluna-horarios`) and **~24 animation classes that did not generate
CSS none** — `animate-in`, `fade-in-0`, `zoom-in-95`, `slide-in-from-*` come from
plugin `tailwindcss-animate`, which was never installed here, and class that
Tailwind knows no failure in silence. The entire overlap of the product opened dry,
with the green build.

| canonical type | status | where |
| ----------------------- | ------------------------------------------------------------------------------------------------ | -------------------------- |
| 1. Page transition | **Not built, by decision** — see below | — |
| 2. Component enter/exit | Built: `.ds-cortina`, `.ds-gaveta`, `.ds-modal`, `.ds-painel` | `app/globals.css` |
| 3. Hover state | Partial: button has the indentation of `:active`; interactive card highlighting was not built | `components/ui/button.tsx` |
| 4. Skeleton shimmer | Built, with the color that the house measured as readable (the one in the document came from the showcase palette) | `.ds-esqueleto` |

To reconfirm without believing this table:

```bash
grep -n '^@keyframes' app/globals.css          # o que existe
grep -rn 'animate-in\|slide-in-from' components/ui   # deve voltar vazio
```

**Why page transition doesn't exist.** The idiomatic hook is a
`app/app/template.tsx`, which Next retraces with each navigation. He adds a
`<div>` between the shell `<main>` and the page — and **55 pages of `app/app/**`
use `h-full`, `flex-1` or `min-h-0` in the root**, counting `<main>` as the parent
direct. With the wrapper in the middle, `h-full` resolves against a tall div
automatic: silent layout collapse across the entire tenant area. Apply by
page was rejected for another reason — at `/app/inbox/[id]` the page goes back to
each CONVERSATION opened, and the "screen transition" would turn into a blink per click.
The way to build it is to remove the `h-full` from the root of the pages; It's refactoring
of layout, not of movement.

## Filosofia

Motion in DeskcommCRM **communicates spatial continuity** — the interface does not "appear", it "moves" from the previous to the current position. It's not decoration, it's not celebration, it's not "modernity". Every animation has a purpose; what you don't have, leaves.

Four tests for each animation:

1. **Can I explain what this animation communicates in one sentence?** If the answer is "it looks beautiful", remove it.
2. **Is the duration proportional to the visual distance?** 8px translate → 200ms; 100% slide → 320ms+.
3. **Does the curve match the type of movement?** Smooth entry (`ease-out` sharp), firm exit (`ease-in`), punctual playfulness (`spring`).
4. **Does it work with `prefers-reduced-motion: reduce`?** Yes, or it falls back to a simple fade.

## 4 canonical types

### 1. Page transition

When navigation changes the entire view (`/inbox` → `/kanban`).

```css
@keyframes ds-page-enter {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
.page {
  animation: ds-page-enter 320ms cubic-bezier(0.16, 1, 0.3, 1);
}
```

Curva: `cubic-bezier(0.16, 1, 0.3, 1)` (`motion-slow`). 320ms. Always fade + 8px rise (never just fade).

### 2. Component enter/exit (modal/sheet)

Modal: scale 0.985 → 1 + translateY(8px) → 0 + fade. 320ms **`ease-out-slow`**.
Sheet: translateX(100%) → 0 + fade backdrop. 320ms **`ease-out-slow`**.

> **These two lines said `ease-spring`, and contradicted the curve table
> of this same document**, which sends `ease-out-slow` in "page enter, modal,
> sheet". The table is right: `ease-spring` is `cubic-bezier(0.34, 1.56, 0.64, 1)`
> e passes 1 along the way. In a drawer anchored to the edge, this passage draws the
> drawer GOING OVER the edge and back — opens an empty strip of a few pixels
> between it and the side of the screen, in the middle of the entrance. Corrected on 10/05/2026, together
> of implementation.

```css
@keyframes ds-modal-in {
  from {
    opacity: 0;
    transform: translateY(8px) scale(0.985);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}
```

Backdrop enters with a 200ms ease-base fade **before** the content (5–10ms offset).

### 3. Hover state

Cards interativos: `translateY(-1px)` + `border-color: accent` + `shadow-sm`. 150–200ms `ease-out`.

```css
.card-interactive {
  transition:
    border-color 120ms cubic-bezier(0.2, 0, 0, 1),
    transform 200ms cubic-bezier(0.16, 1, 0.3, 1),
    box-shadow 200ms cubic-bezier(0.16, 1, 0.3, 1);
}
.card-interactive:hover {
  transform: translateY(-1px);
}
```

Buttons: `transform: translateY(1px)` on `:active` (pressed feel), 80ms (instantaneous).

### 4. Skeleton shimmer

Loader visual: linear-gradient atravessa o elemento da direita pra esquerda, infinito.

```css
.skeleton {
  background: linear-gradient(
    90deg,
    var(--ds-surface-elevated) 0%,
    color-mix(in srgb, var(--ds-surface-elevated) 60%, var(--ds-accent-soft)) 50%,
    var(--ds-surface-elevated) 100%
  );
  background-size: 200% 100%;
  animation: ds-shimmer 1.6s linear infinite;
}
@keyframes ds-shimmer {
  0% {
    background-position: 200% 0;
  }
  100% {
    background-position: -200% 0;
  }
}
```

Duration 1.6s (not 1s — becomes frantic; not 2s — becomes slow).

---

## Canonical curves

| Token | cubic-bezier | Where to use |
| --------------- | ----------------------- | ------------------------------------ |
| `ease-out-fast` | `(0.2, 0, 0, 1)` | Hover, micro-feedback (color, border) |
| `ease-base` | `(0.25, 0.1, 0.25, 1)` | Default UI (fade, color shift) |
| `ease-out-slow` | `(0.16, 1, 0.3, 1)` | Page enter, modal, sheet |
| `ease-spring` | `(0.34, 1.56, 0.64, 1)` | Pop, drag confirm, badge celebration |

## Durations

| Token | Value | When |
| --------------- | ----- | ---------------------------------- |
| `motion-fast`   | 120ms | Hover state, color, border         |
| `motion-base`   | 200ms | Fade simples, color shift composto |
| `motion-slow`   | 320ms | Page transition, modal, sheet      |
| `motion-spring` | 420ms | Spring pop (raro)                  |

**Rule:** durations outside this table are prohibited. If you need 250ms, use 200; of 280, use 320.

---

## Principles

- **Never animate more than 2 properties simultaneously** (except shadow + border, which go together). More than that becomes noise.
- **Sempre incluir transform companheiro do fade.** Fade puro (`opacity 0 → 1`) parece flicker; fade + translate(Y/X) parece movimento.
- **Curve matches origin.** Hover (from outside to inside) uses `ease-out`; click (from the inside out) uses `ease-in` — but we rarely animate click output.
- **Stagger is special.** List input with each item delayed by 50ms is acceptable **once per session** (first load). After scroll/refetch, no stagger.

---

## `prefers-reduced-motion`

Always respect. Instead of removing all animation, **simplify to fade-only with reduced duration**:

```css
@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}
```

Skeleton shimmer can maintain (does not cause motion sickness).

---

## Anti-patterns

❌ **Spring with strong bounce.** `cubic-bezier(0.68, -0.55, 0.27, 1.55)` or similar. Makes the element "jump". Reserve subtle bounce (`1.56`) for rare cases.

❌ **Decorative parallax.** Hero scroll with 3 layers moving at different speeds. It doesn't fit with soft-tech.

❌ **Fade-in without transform companion.** Turns flicker on low rate monitor.

❌ **List scroll animation.** Scroll is fluid by nature; Adding animation to items entering the viewport costs CPU and generates visual noise.

❌ **Loading with more than 1 animated element.** Spinner + skeleton + pulsing text = chaos. Choose **one**: skeleton, or spinner, or text.

❌ **Transition on `all`.** `transition: all 200ms` includes `width`, `height` and other expensive properties. Always list what changes: `transition: background 120ms, border-color 120ms`.

❌ **Duration > 500ms in functional UI.** Modal entering 600ms seems stuck. Spring/celebration can go up to 600ms; Normal UI never.
