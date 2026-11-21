# English migration — ticket board

Owner ticks a box **after merging** the ticket's PR into `feat/english-code`. Agents never edit this file.
Plan: [PLAN.md](PLAN.md) · Rules for agents: [AGENT-BRIEF.md](AGENT-BRIEF.md) · Prompts: [tickets/README.md](tickets/README.md)

## Done before the agents (Claude, 2026-11-22)
- [x] P0 freeze: tag `checkpoint/ui-english`, branch `feat/english-code`, tag `en-phase-0`
- [x] Tools: `scan.mjs`, `rename.mjs` (verified), `translate.mjs` (optional), `make-tickets.mjs`
- [x] Ticket scopes generated from scans at 10e01114e

## W1 — file-local English (all parallel, start now)

Code — [tickets/W1-C.md](tickets/W1-C.md):

| ✓ | Ticket | Files | Size | Areas |
|---|---|---|---|---|
| [ ] | W1-C01 | 266 | 509k | app/(public)/, app/403/, app/500/, app/503/, app/account-suspended/, app/acesso-revogado/ +7 |
| [ ] | W1-C02 | 240 | 466k | app/api/v1/ai/, app/api/v1/anuncios/, app/api/v1/attendants/, app/api/v1/audit/, app/api/v1/auth/, app/api/v1/automation-rules/ +14 |
| [ ] | W1-C03 | 188 | 584k | app/api/v1/contacts/, app/api/v1/conversation-tags/, app/api/v1/conversations/, app/api/v1/conversions/, app/api/v1/cron/, app/api/v1/demandas/ +1 |
| [ ] | W1-C04 | 191 | 580k | app/api/v1/external-db/, app/api/v1/financeiro/, app/api/v1/health/, app/api/v1/honorarios/, app/api/v1/imports/, app/api/v1/integrations/ +19 |
| [ ] | W1-C05 | 149 | 449k | app/api/v1/proposals/, app/api/v1/prospecting/, app/api/v1/rastreio/, app/api/v1/reports/, app/api/v1/settings/, app/api/v1/system/ +14 |
| [ ] | W1-C06 | 323 | 572k | app/app/ai/, app/app/ajuda/, app/app/analise/, app/app/audit/, app/app/cadencias/, app/app/calls/ +26 |
| [ ] | W1-C07 | 258 | 547k | app/app/settings/, app/app/tasks/, app/app/team/, app/app/templates/, app/app/webhooks/, app/app/ +12 |
| [ ] | W1-C08 | 191 | 404k | components/agenda/, components/ai/, components/app/, components/auth/, components/branding/, components/campanhas/ +9 |
| [ ] | W1-C09 | 196 | 584k | components/inbox/, components/kanban/, components/modulos/, components/operacao/, components/prospecting/, components/recursos-opcionais/ +6 |
| [ ] | W1-C10 | 366 | 470k | components/ui/, components/variaveis/, components/voice/, curso/, evidence/, hooks/ +2 |
| [ ] | W1-C11 | 125 | 419k | lib/agenda/, lib/agendamento-mensagem/, lib/agent-engine/agent/abertura/, lib/agent-engine/agent/conversa-do-caso/ |
| [ ] | W1-C12 | 104 | 599k | lib/agent-engine/agent/ |
| [ ] | W1-C13 | 122 | 521k | lib/agent-engine/agent/, lib/agent-engine/cron/, lib/agent-engine/db/, lib/agent-engine/edge/, lib/agent-engine/flywheel/ |
| [ ] | W1-C14 | 123 | 481k | lib/agent-engine/guardrails/, lib/agent-engine/health/, lib/agent-engine/obs/, lib/agent-engine/pacing/, lib/agent-engine/queue/, lib/agent-engine/spinning/ +9 |
| [ ] | W1-C15 | 167 | 578k | lib/ai/decisao/, lib/ai/dispatcher/, lib/ai/elegibilidade/, lib/ai/embeddings/, lib/ai/evolution/, lib/ai/guardrails/ +11 |
| [ ] | W1-C16 | 96 | 350k | lib/api/, lib/atendimento/, lib/audit/, lib/auth/ |
| [ ] | W1-C17 | 161 | 568k | lib/automation/, lib/avisos/, lib/branding/, lib/brasil-api/, lib/cadencias/ |
| [ ] | W1-C18 | 173 | 593k | lib/campanhas/, lib/carteira/, lib/catalogo/, lib/channels/adapters/, lib/channels/bot/, lib/channels/graph-parceiro/ +4 |
| [ ] | W1-C19 | 168 | 465k | lib/channels/, lib/cobranca/, lib/cold-call/ |
| [ ] | W1-C20 | 156 | 563k | lib/contacts/, lib/conversas/, lib/conversoes/, lib/crm-b2b/, lib/cron/, lib/crypto/ +7 |
| [ ] | W1-C21 | 93 | 192k | lib/extensions/, lib/external-db/, lib/financeiro/ |
| [ ] | W1-C22 | 165 | 585k | lib/followup/, lib/grupos/, lib/http/, lib/i18n/, lib/impersonate/ |
| [ ] | W1-C23 | 91 | 268k | lib/inbox/, lib/instalacao/, lib/kanban/ |
| [ ] | W1-C24 | 116 | 509k | lib/leads/, lib/legal/ |
| [ ] | W1-C25 | 130 | 497k | lib/lgpd/, lib/log/, lib/mapas/, lib/materiais/, lib/mcp/ |
| [ ] | W1-C26 | 190 | 585k | lib/messaging/, lib/metas/, lib/metrics/, lib/modulos/, lib/navigation/, lib/net/ +10 |
| [ ] | W1-C27 | 175 | 446k | lib/propostas/, lib/prospecting/, lib/pwa/, lib/query/, lib/recursos-opcionais/, lib/relatorios/ +6 |
| [ ] | W1-C28 | 150 | 521k | lib/schemas/, lib/sentry/, lib/settings/, lib/supabase/, lib/system/, lib/tabela-de-valores/ +16 |
| [ ] | W1-C29 | 189 | 589k | lib/waha/, lib/webhooks/, lib/, loop/, scripts/, tests/api/ +1 |
| [ ] | W1-C30 | 29 | 82k | tests/e2e/fixtures/, tests/e2e/helpers/, tests/e2e/utils/ |
| [ ] | W1-C31 | 125 | 595k | tests/e2e/ |
| [ ] | W1-C32 | 122 | 483k | tests/e2e/, tests/fixtures/, tests/helpers/ |
| [ ] | W1-C33 | 232 | 596k | tests/invariants/ |
| [ ] | W1-C34 | 215 | 598k | tests/invariants/ |
| [ ] | W1-C35 | 235 | 581k | tests/invariants/, tests/journeys/, tests/mysql/, tests/provas/, tests/qa/, tests/setup/ +2 |
| [ ] | W1-C36 | 9 | 52k | tests/unit/helpers/ |
| [ ] | W1-C37 | 219 | 597k | tests/unit/ |
| [ ] | W1-C38 | 202 | 597k | tests/unit/ |
| [ ] | W1-C39 | 247 | 597k | tests/unit/ |
| [ ] | W1-C40 | 229 | 593k | tests/unit/ |
| [ ] | W1-C41 | 237 | 598k | tests/unit/ |
| [ ] | W1-C42 | 259 | 598k | tests/unit/ |
| [ ] | W1-C43 | 208 | 599k | tests/unit/ |
| [ ] | W1-C44 | 246 | 599k | tests/unit/ |
| [ ] | W1-C45 | 280 | 597k | tests/unit/ |
| [ ] | W1-C46 | 136 | 518k | tests/unit/, tests/, workers/, (root) |

Docs — [tickets/W1-D.md](tickets/W1-D.md):

| ✓ | Ticket | Files | Size | Areas |
|---|---|---|---|---|
| [ ] | W1-D01 | 89 | 663k | .agents/, .changes/, .claude/, .github/, .specs/, app/ +3 |
| [ ] | W1-D02 | 38 | 598k | docs/architecture/, docs/audits/, docs/brand/, docs/business-rules/, docs/decola-ai/, docs/deploy-hostgator/ +2 |
| [ ] | W1-D03 | 46 | 589k | docs/design/, docs/doctrine/, docs/evidence/, docs/features/, docs/growth/, docs/handoff/ +1 |
| [ ] | W1-D04 | 4 | 649k | docs/handoffs/ |
| [ ] | W1-D05 | 8 | 542k | docs/handoffs/ |
| [ ] | W1-D06 | 19 | 567k | docs/handoffs/, docs/i18n/, docs/integracao/, docs/mcp/, docs/modulos/ |
| [ ] | W1-D07 | 10 | 224k | docs/prd/, docs/presentation/, docs/release/ |
| [ ] | W1-D08 | 26 | 539k | docs/research/ |
| [ ] | W1-D09 | 30 | 304k | docs/runbooks/, docs/saas/, docs/security/ |
| [ ] | W1-D10 | 12 | 692k | docs/specs/ |
| [ ] | W1-D11 | 36 | 639k | docs/specs/ |
| [ ] | W1-D12 | 13 | 642k | docs/stories/epics/ |
| [ ] | W1-D13 | 4 | 102k | docs/stories/epics/, docs/superpowers/handoffs/ |
| [ ] | W1-D14 | 20 | 685k | docs/superpowers/plans/ |
| [ ] | W1-D15 | 12 | 472k | docs/superpowers/plans/ |
| [ ] | W1-D16 | 10 | 686k | docs/superpowers/plans/, docs/superpowers/reports/ |
| [ ] | W1-D17 | 16 | 314k | docs/superpowers/specs/ |
| [ ] | W1-D18 | 22 | 599k | docs/testing/, docs/webhooks/ |
| [ ] | W1-D19 | 94 | 699k | docs/, evidence/, experiments/, hooks/ |
| [ ] | W1-D20 | 40 | 472k | hostgator-setup-kit/, infra/, lib/, loop/, plan/, scripts/ +4 |

Shell/SQL comments — [tickets/W1-SH-SQL.md](tickets/W1-SH-SQL.md):

- [ ] W1-SH
- [ ] W1-SQL

## W2 — naming maps (all parallel, start now with W1) — [tickets/W2-maps.md](tickets/W2-maps.md)

- [ ] W2-EXP-01
- [ ] W2-EXP-02
- [ ] W2-EXP-03
- [ ] W2-EXP-04
- [ ] W2-EXP-05
- [ ] W2-EXP-06
- [ ] W2-EXP-07
- [ ] W2-EXP-08
- [ ] W2-EXP-09
- [ ] W2-PATHS
- [ ] W2-ROUTES
- [ ] W2-DB-01
- [ ] W2-DB-02
- [ ] W2-DB-03
- [ ] W2-DB-04
- [ ] W2-DB-05
- [ ] W2-CONTRACTS

## G1 + W3 — apply renames (serial, in this order) — [tickets/W3-apply.md](tickets/W3-apply.md)

- [ ] G1 gate + map reconciliation · tag `en-w1`
- [ ] W3-01 exported identifiers
- [ ] W3-02 folder/file moves
- [ ] W3-03 fresh English schema + types
- W3-04 (parallel after W3-03): [ ] W3-04a · [ ] W3-04b · [ ] W3-04c · [ ] W3-04d · [ ] W3-04e · [ ] W3-04f · [ ] W3-04g · [ ] W3-04h
- [ ] W3-05 DB verification + migration doctrine · tag `en-w3-db`
- [ ] W3-06 routes
- [ ] W3-07 contracts · tag `en-w3`

## W4 — finishing (parallel) — [tickets/W4-W5-finish.md](tickets/W4-W5-finish.md)

- [ ] W4-00 generate string scopes
- [ ] W4-STR-01…nn (list added by W4-00)
- [ ] W4-INPUT
- [ ] W4-KIT
- [ ] W4-BRAND
- [ ] W4-RELEASE
- [ ] W4-DOCTRINE
- [ ] gate · tag `en-w4`

## W5 — test reconciliation (parallel)

- [ ] W5-00 full run + split
- [ ] W5-T01…nn (list added by W5-00)
- [ ] gate · tag `en-w5`

## W6 — final review (Claude)

- [ ] full gates, browser QA, regressions, merge to `main`, tag `v1.0.0`
