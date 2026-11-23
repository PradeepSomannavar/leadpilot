# `/design` — Design System Showcase

> **Note on the folder name:** the brief called for `app/_design/`, but Next.js
> treats folders prefixed with `_` as private (they do not produce routes). To
> make `/design` accessible, the folder was named `app/design/` (without the
> underscore). If you prefer the prefix, rename the folder and add a redirect
> in `next.config.ts`.

An isolated, interactive dashboard for refining DeskcommCRM's visual direction
before applying it to the app. It leaves the global `app/layout.tsx` untouched
and has its own `layout.tsx` with `<VariantProvider>` and scoped CSS in `showcase.css`.

## How to run

```bash
pnpm dev
# acesse http://127.0.0.1:3000/design  (ou :3001 se a 3000 estiver ocupada)
```

The route is public (no authentication) and has `robots: noindex`.

## How to navigate

1. **Sidebar** — navigate between 8 sections: Tokens, Palettes, Typography,
   Density, Components, Patterns, Motion, and Iconography.
2. **Top bar** — switch **palette + typography + density + theme** at runtime
   using CSS custom properties. All settings persist in `localStorage` under
   the key `deskcomm.designshowcase.v1`.
3. **Central canvas** — the active section. Each variant has an "Aplicar X"
   button for switching from the content itself, not just the switcher.

## Visual direction

> Soft-tech / calm — muted neutrals (greige/warm gray, **not** slate/zinc),
> 1 bold but unsaturated accent, smooth motion, generous whitespace, and
> typographic hierarchy over decoration.

### Palettes (5)
`Sage` · `Clay` · `Mist` · `Plum` · `Olive` — each with 11 accent stops,
11 neutral greige stops, 4 states (success/warning/error/info), and
**independently defined light and dark versions** (not inverted).

### Font pairings (4)
1. Bricolage Grotesque + Plus Jakarta Sans (default)
2. Fraunces + Manrope
3. Atkinson Hyperlegible (mono-stack a11y-first)
4. Source Serif 4 + IBM Plex Sans

Inter / Geist / Space Grotesk are **off-limits** because they are overrepresented in training data.

### Densities (3)
- `Aerada` · row 56 / gap 24 (Notion-like)
- `Equilibrada` · row 44 / gap 16 (Things-like, default)
- `Compacta` · row 32 / gap 8 (Linear-like)

## Architecture

- `lib/tokens.ts` — single source of truth for colors, fonts, density, and motion.
- `lib/fonts.ts` — all fonts are loaded via `next/font/local` (files in `app/fonts/`)
  when `_design/layout.tsx` initializes (isolated scope). CSS variables are exposed globally.
- `lib/variant-context.tsx` — React context and `setProperty` on `:root` to
  inject tokens. Hydrates from `localStorage`.
- `showcase.css` — all showcase styles use the `.ds-*` prefix. They do not affect
  the rest of the app.
- `sections/Section*.tsx` — one per tab.
- `components/Switcher.tsx` — the control in the top-right corner.

## Notable decisions

- **Default**: `Sage + Bricolage/Jakarta + Equilibrada + Light`. Sage feels calm
  without looking like a mental-health cliché. Bricolage's width axis helps
  establish hierarchy in inbox headers.
- **Recommended iconography**: Phosphor (duotone). See the Iconography section for the rationale.
- **CSS variables, not Tailwind classes**: the showcase deliberately sits outside
  the app theme to avoid changing it before the final decision. Once a variant
  is selected, it moves into `@theme inline` in `app/globals.css` with
  `var(--accent-N)`, and the tokens become part of the build. (Before Tailwind 4,
  the target was `theme.extend.colors` in `tailwind.config.ts`, which no longer exists.)
