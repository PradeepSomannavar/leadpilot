---
title: Screen Flow — DeskcommCRM Journey Map and Screens
parent: docs/design-system/00-overview.md
version: 0.1
status: under review
date: 2026-04-28
owner: Rafael Melgaço
---

# Screen Flow — Index

> Exhaustive mapping of **who uses it**, **what journeys exist**, **what screens need to be built**, **how they connect**, and **what states each carries** — before any actual UI thread. This folder precedes stories and UI specs; serves as a visual contract between PRDs (PT-BR, MVP-B priority).

## Recommended reading order

| # | Archive | What delivers |
|---|---|---|
| 1 | [`00-personas.md`](./00-personas.md) | 5 personas with JTBD, frustrations and metrics |
| 2 | [`01-sitemap.md`](./01-sitemap.md) | Canonical route tree Next.js (app + admin) |
| 3 | [`02-journeys.md`](./02-journeys.md) | 5 step-by-step critical journeys |
| 4 | [`03-screen-inventory.md`](./03-screen-inventory.md) | Exhaustive table of ~70 screens with states |
| 5 | [`04-clickflows.md`](./04-clickflows.md) | Mermaid Diagrams `flowchart` by flow |
| 6 | [`05-state-machines.md`](./05-state-machines.md) | State Machines (`stateDiagram-v2`) |
| 7 | [`06-empty-states-and-errors.md`](./06-empty-states-and-errors.md) | Catalog of empty states and errors in PT-BR |
| 8 | [`07-responsive-strategy.md`](./07-responsive-strategy.md) | Behavior by breakpoint |
| 9 | [`08-accessibility.md`](./08-accessibility.md) | Atalhos, ARIA, foco e contraste |

## Principles that govern this entire package

1. **Inbox 3 columns is the "home" of the product** — post-login, all BPO operators and attendants fall into `/app/inbox`. Dashboard is secondary.
2. **Super-admin BPO has a separate UI (`/admin`)** with cross-tenant inbox as default — it operates by serving, not passively monitoring.
3. **Realtime is visual invariant** — every surface has a reconnection banner; no UI assumes stable channel.
4. **The cell phone has the app installed (PWA from the same Next)** — the attendant installs the system on the device and receives notifications when it is closed; decision and phases in [ADR-0006](../../adr/0006-app-in-mobile-and-to-pwa-of-same-next.md). The screens continue to degrade gracefully in small widths.
5. **Vocabulary is injected via hook** — no hardcoda screen "Order", "Customer", "Paid"; everything goes through `usePipelineVocabulary()`.
6. **LGPD is a first-class citizen** — request becomes an actionable screen (`/app/lgpd/requests/[id]`), not hidden flow.

## Diagram conventions

- Mermaid `flowchart` for clickflows (decisions with `{}` and states with `()`)
- Mermaid `stateDiagram-v2` for lifecycles
- Screens referenced by sitemap path (`/app/inbox/[conversationId]`)
- PRDs citados como `Sub-PRD 04 §3.6` (sub-prd + section)
