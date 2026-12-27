# English migration — ticket board

Owner ticks a box **after merging** the ticket's PR into `feat/english-code`. Agents never edit this file.
Plan: [PLAN.md](PLAN.md) · Rules for agents: [AGENT-BRIEF.md](AGENT-BRIEF.md) · Prompts: [tickets/README.md](tickets/README.md)

## ▶ Resume here (updated 2026-11-28)
- **Merged:** all W2 naming-map PRs listed below; W1-C01 through #33; W1-D01 through #31. Coordinator: GPT-6.1 Sol.
- **Merged as partial, NOT complete:** W1-C02 #34 and W1-C03 #32. C02 needs retained-local review; C03 still has substantial untranslated test titles. See [the review and remaining work](reviews/2026-11-28-w1-review.md).
- **Not started yet:** W1-C04…C24, W1-D02…D20, W1-SH, W1-SQL. G1/W3 have not started.
- **Review tools:** `check-w1.mjs <ID>`, `check-db-map.mjs <maps…>`, `check-contracts-map.mjs`. The W1 checker does NOT prove semantic equivalence or title completeness: it missed a removed default and untranslated titles. Source-reading guards must be baseline-compared, not deferred automatically to W5.
- **To restart:** one OpenCode session per ticket, each with the line
  `Ticket <ID>: follow C:\Users\Asus\DeskcommCRM\docs\english-migration\tickets\WORKER.md exactly, with TICKET=<ID>.`
  Keep about 4 at a time.
- **Continue C02/C03:** start from the latest `origin/feat/english-code`, preserve the reviewed fixes, and list every remaining file/guard-dependent exception honestly. Merging a partial PR does not finish its ticket.
- **Verification:** 465-file integration run, all failing files rerun on unchanged baseline, 29 introduced failures corrected; affected checks, typecheck and lint rerun. There remain 118 baseline failures in that selected run; this is not a full-suite green. Details and limits are in the review above.

## Done before the agents (Claude, 2026-11-22)
- [x] P0 freeze: tag `checkpoint/ui-english`, branch `feat/english-code`, tag `en-phase-0`
- [x] Tools: `scan.mjs`, `rename.mjs` (verified), `strip-comments.mjs`, `make-tickets.mjs`, `translate.mjs` (optional)
- [x] **W0 comment cleanup**: long comments shortened / deleted, 20.5M → 5.7M chars (Portuguese comments 19.3M → 5.2M); typecheck 0, lint 0 errors; 15 guard-test regressions fixed by restoring 24 files · tag `en-w0`
- [x] Ticket scopes generated from scans at 6eb77fa70

## W1 — file-local English (all parallel, start now)

Code — [tickets/W1-C.md](tickets/W1-C.md):

| ✓ | Ticket | Files | Size | Areas |
|---|---|---|---|---|
| [x] #8, #12, #14, #25, #33 (reviewed) | W1-C01 | 503 | 419k | app/(public)/, app/403/, app/500/, app/503/, app/account-suspended/, app/acesso-revogado/ +27 |
| ◐ #26, #34 — retained-local review remains | W1-C02 | 328 | 421k | app/api/v1/contacts/, app/api/v1/conversation-tags/, app/api/v1/conversations/, app/api/v1/conversions/, app/api/v1/cron/, app/api/v1/demandas/ +23 |
| ◐ #24, #32 — untranslated titles remain | W1-C03 | 382 | 444k | app/api/v1/pipelines/, app/api/v1/plataformas-de-anuncio/, app/api/v1/products/, app/api/v1/proposals/, app/api/v1/prospecting/, app/api/v1/rastreio/ +22 |
| [ ] | W1-C04 | 415 | 449k | app/app/campaigns/, app/app/cold-call/, app/app/comandas/, app/app/companies/, app/app/connections/, app/app/contacts/ +39 |
| [ ] | W1-C05 | 373 | 443k | components/ai/, components/app/, components/auth/, components/branding/, components/campanhas/, components/channels/ +23 |
| [ ] | W1-C06 | 454 | 357k | curso/, evidence/, hooks/, lib/admin/, lib/agencias/, lib/agenda/ +1 |
| [ ] | W1-C07 | 176 | 355k | lib/agent-engine/agent/, lib/agent-engine/cron/, lib/agent-engine/db/ |
| [ ] | W1-C08 | 121 | 232k | lib/agent-engine/edge/, lib/agent-engine/flywheel/, lib/agent-engine/guardrails/, lib/agent-engine/health/, lib/agent-engine/obs/, lib/agent-engine/pacing/ +4 |
| [ ] | W1-C09 | 321 | 423k | lib/ai/, lib/ajuda/, lib/api/, lib/atendimento/, lib/audit/, lib/auth/ |
| [ ] | W1-C10 | 245 | 351k | lib/automation/, lib/avisos/, lib/branding/, lib/brasil-api/, lib/cadencias/, lib/campanhas/ +2 |
| [ ] | W1-C11 | 356 | 440k | lib/channels/, lib/cobranca/, lib/cold-call/, lib/contacts/, lib/conversas/, lib/conversoes/ +8 |
| [ ] | W1-C12 | 303 | 438k | lib/escalacao/, lib/event-log/, lib/extensions/, lib/external-db/, lib/financeiro/, lib/followup/ +4 |
| [ ] | W1-C13 | 238 | 349k | lib/inbox/, lib/instalacao/, lib/kanban/, lib/leads/, lib/legal/, lib/lgpd/ +3 |
| [ ] | W1-C14 | 354 | 390k | lib/mcp/, lib/messaging/, lib/metas/, lib/metrics/, lib/modulos/, lib/navigation/ +12 |
| [ ] | W1-C15 | 324 | 439k | lib/prospecting/, lib/pwa/, lib/query/, lib/recursos-opcionais/, lib/relatorios/, lib/release/ +31 |
| [ ] | W1-C16 | 111 | 120k | scripts/, tests/api/ |
| [ ] | W1-C17 | 269 | 419k | tests/e2e/, tests/fixtures/, tests/helpers/ |
| [ ] | W1-C18 | 449 | 450k | tests/invariants/ |
| [ ] | W1-C19 | 219 | 211k | tests/invariants/, tests/journeys/, tests/mysql/, tests/provas/, tests/qa/, tests/setup/ +3 |
| [ ] | W1-C20 | 434 | 449k | tests/unit/ |
| [ ] | W1-C21 | 428 | 450k | tests/unit/ |
| [ ] | W1-C22 | 473 | 449k | tests/unit/ |
| [ ] | W1-C23 | 473 | 448k | tests/unit/ |
| [ ] | W1-C24 | 421 | 405k | tests/unit/, tests/, workers/, (root) |

Docs — [tickets/W1-D.md](tickets/W1-D.md):

| ✓ | Ticket | Files | Size | Areas |
|---|---|---|---|---|
| [x] #23, #27, #31 (reviewed) | W1-D01 | 89 | 663k | .agents/, .changes/, .claude/, .github/, .specs/, app/ +3 |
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

- [x] W2-EXP-01 (#3 — 938 entries; 37 exported constants left for G1)
- [x] W2-EXP-02 (#5 — 1524 entries, 29 terms)
- [x] W2-EXP-03 (#4 — 778 entries, 36 terms)
- [x] W2-EXP-04 (#6 — 701 entries, 10 terms)
- [x] W2-EXP-05 (#10 — 1979 entries)
- [x] W2-EXP-06 (#7 — 1551 entries, 8 terms)
- [x] W2-EXP-07 (#9 — 632 entries, 14 terms)
- [x] W2-EXP-08 (#11 — 1313 entries)
- [x] W2-EXP-09 (#13 — 797 entries, 6 terms)
- [x] W2-PATHS (#16 — 7,223 moves, replay-verified)
- [x] W2-ROUTES (#15 — 218 routes + 120 external URLs; apply deepest-first)
- [x] W2-DB-01 (#17 — 14 tables, 210 columns, 156 values, 171 other names; checked with check-db-map.mjs)
- [x] W2-DB-02 (#18 — 9 tables, 138 columns, 192 values, 88 other names)
- [x] W2-DB-03 (#21 — 7 tables, 68 columns, 138 values, 53 other names)
- [x] W2-DB-04 (#20 — 4 tables, 28 columns, 30 values, 40 other names)
- [x] W2-DB-05 (#22 — 267 functions, 105 triggers, 2 buckets, 6 realtime names; TRIGGER ORDER must be preserved in W3-03)
- [x] W2-CONTRACTS (#19 — 522 entries in 9 sections; all names found in their files; the bare `deskcomm-` image prefix entry must only touch image names in W4-BRAND)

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
