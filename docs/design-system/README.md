# Design System DeskcommCRM — Canonical Documentation

> **Version:** v1.0 (locked on 2026-04-28)
> **Status:** Active
> **Direction:** Soft-tech / calm, anti-generic
> **Visual stack:** Sage + Atkinson Hyperlegible + IBM Plex Mono + Aerada + Phosphor (duotone)

This folder is the **canonical source** of DeskcommCRM's visual language. Every UI decision must consult these documents before implementation. When there is a conflict between code and doc, **doc wins** — adjust the code.

## Index

| # | Document | What it covers |
|---|-----------|-------------|
| 00 | [Overview](./00-overview.md) | Philosophy, principles, references |
| 01 | [Foundation Tokens](./01-foundation-tokens.md) | Spacing, radius, shadow, motion, z-index |
| 02 | [Sage Palette](./02-palette-sage.md) | 22 stops with hex (light + dark), states, contrast |
| 03 | [Typography](./03-typography.md) | Atkinson Hyperlegible, Scale, IBM Plex Mono |
| 04 | [Aerated Density](./04-density-aerada.md) | Row 56 / gap 24, when overrider |
| 05 | [Phosphor Iconography](./05-iconography-phosphor.md) | Duotone, feature mapping |
| 06 | [Components](./06-components.md) | custom shadcn + product components |
| 07 | [Motion Language](./07-motion-language.md) | 4 canonical types, curves, durations |
| 08 | [Voice and Tone](./08-voice-and-tone.md) | PT-BR calm professional, microcopy |
| 09 | [Anti-patterns](./09-anti-patterns.md) | What not to do, with alternatives |

## Map decision → source of truth

| Decision | Where is she canonized | When to consult |
|---------|----------------------|------------------|
| Color (hex, stop, state) | `02-palette-sage.md` + `app/design/lib/tokens.ts` | Whenever referencing a color |
| Spacing / radius / shadow | `01-foundation-tokens.md` + `app/design/lib/tokens.ts` | Whenever writing layout CSS |
| Text size/weight | `03-typography.md` | When creating headers, body, data, captions |
| Inbox / kanban / table row height | `04-density-aerada.md` | When drawing lists and grids |
| Which icon to use for feature X | `05-iconography-phosphor.md` | By adding new icon |
| Variant/state of a shadcn component | `06-components.md` | Before creating new component |
| Duration and animation curve | `07-motion-language.md` | Every time you add `transition` or `animation` |
| Error/success/empty copy | `08-voice-and-tone.md` | When writing microcopy |
| "Can I use X?" (Inter, purple gradient, etc.) | `09-anti-patterns.md` | When in doubt about a choice |

## Source of truth (code)

- `app/design/lib/tokens.ts` — tokens em TypeScript (cor, spacing, radius, shadow, motion)
- `app/design/lib/fonts.ts` — font configuration via `next/font/google`
- `app/design/showcase.css` — CSS vars `.ds-*` canonical
- `app/design/` — browsable showcase at `/design`

## Versionamento

- **v1.0** (2026-04-28) — paleta Sage, tipografia Atkinson, densidade Aerada, iconografia Phosphor lockados.
- Major version changes require PR + design owner review. Patches (hex adjustment by ±2 brightness, new icons, new microcopy examples) can go straight.
