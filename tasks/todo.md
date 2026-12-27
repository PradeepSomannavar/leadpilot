# DeskcommCRM — Construction Workflow

Order defined by Rafael: **PRD → Business Rules → Specs → Epics → Stories → Plan with Tasks**.

---

## Phase 0 — Brainstorming (in progress)

- [x] Understand demand and confirm with the user
- [x] Decide tenancy model (classic multi-tenant since day 1)
- [x] Decide MVP scope (Option B — with AI core)
- [x] Decide e-commerce integration (Nuvemshop only)
- [x] Decide first tenant profile (medium SME)
- [x] Read reference material from the Nichado CRM Class WAHA
- [x] Decide to adopt the reference architecture (full, option A)
- [x] Create skeleton of project docs
- [x] Preserve reference synthesis in `docs/research/`

## Phase 1 — PRD-Master + sub-PRDs

- [x] Write PRD-Mestre (`docs/prd/00-prd-master.md`) — vision, problem, scope, stakeholders, metrics, constraints — **v0.1 written, under review by Rafael**
- [x] Sub-PRD 01: Base Platform (auth, multi-tenant, RBAC, audit, LGPD framework) — **v0.1 written**
- [x] Sub-PRD 02: Customer 360° + deterministic Identity Resolution — **v0.1 written**
- [x] Sub-PRD 03: Channel WhatsApp (WAHA + anti-ban + 24h window + multi-attendant) — **v0.1 written**
- [x] Sub-PRD 04: Kanban Pipeline + Service + Tickets + Handoff — **v0.1 written**
- [x] Sub-PRD 05: Conversational AI (chatbot + RAG per tenant + sentiment detection) — **v0.1 written**
- [x] Sub-PRD 06: Integration Nuvemshop + LGPD webhooks — **v0.1 written**
- [x] Final review of PRD-Mestre + sub-PRDs — **cross-doc consistency spot-check passed**

## Phase 2 — Business Rules

- [x] Tenancy and isolation rules (T-01 to T-08) — at `docs/business-rules/00-business-rules-catalog.md`
- [x] Rules LGPD (L-01 to L-10) — ditto
- [x] Rules WhatsApp (W-01 to W-12) — ditto
- [x] Pipeline rules (P-01 to P-08) — ditto
- [x] Service rules (AT-01 to AT-08) — same
- [x] AI rules (IA-01 to IA-11) — ditto
- [x] Billing/usage rules (B-01 to B-05) — same

## Phase 3 — Technical Specs — **COMPLETE (8 specs, ~60k words)**

- [x] Spec 01 Base Platform (auth, RLS templates, audit, LGPD framework, API conventions)
- [x] Spec 02 Customer 360 + Identity Resolution
- [x] Spec 03 WhatsApp via WAHA Plus
- [x] Spec 04 Kanban Pipeline + Service (UI 3 columns)
- [x] Spec 05 IA + RAG + Sentiment + Handoff
- [x] Spec 06 Nuvemshop + LGPD
- [x] Spec 07 Event Log + Workers + Crons (across)
- [x] Spec 08 Deploy + Observability (cross-cutting)
- [x] 15 Mermaid diagrams at `docs/research/architecture-diagrams.md`

## Fase 3.5 — Design System + Screen Flow (extra) — **COMPLETA**

- [x] Navigable showcase `/design` with 5 palettes + 4 typography + 3 densities + components + motion
- [x] Direction locked: **Sage + Atkinson Hyperlegible + Aerada + Phosphor**
- [x] Tokens materializados em `tailwind.config.ts` + `app/globals.css` + `app/layout.tsx`
- [x] `<ThemeProvider>` with light/dark/system + persistence localStorage
- [x] shadcn components rewritten for Sage (button/card/input/textarea/badge)
- [x] Documentation at `docs/design-system/` (11 files, ~10.4k words)
- [x] Screen flow em `docs/design-system/screen-flow/` (9 arquivos, ~13.8k palavras)
- [x] 94 telas inventariadas + 5 jornadas + 8 clickflows + 9 state machines

## Phase 4 — Epics

- [ ] Epic E1: Base Platform
- [ ] Epic E2: Connection WhatsApp + Inbox Live
- [ ] Epic E3: Customer 360° + Identity Resolution
- [ ] Epic E4: Kanban Pipeline + Human Service
- [ ] Epic E5: IA Conversacional + Handoff
- [ ] Epic E6: Integration Nuvemshop + LGPD
- [ ] Epic E7: Hardening + Observability + Deploy

## Phase 5 — Stories

- [ ] Detail stories of each epic with ACs
- [ ] Estimativas relativas (T-shirt sizing)
- [ ] Prioritize by Now/Next/Later

## Phase 6 — Task Plan

- [ ] Break stories into technical tasks
- [ ] Sequence with explicit dependencies
- [ ] Timeline and milestones
