---
type: index
project: DeskcommCRM
status: draft
last_updated: 2026-07-29
generated_by: auditoria documental (Claude Code)
confidence: high (file inventory is CONFIRMED; thematic grouping is INFERRED)
audited_against: origin/main @ 789dfa6 (v1.0.0, 2026-07-27)
---

# Documentation index — DeskcommCRM

Map of `docs/`'s **154** files `.md`, spread across **20** subfolders — measured in
2026-08-14, with the rulers next to: `git ls-files 'docs/**/*.md' | wc -l` and
`git ls-files 'docs/**/*.md' | sed 's|^docs/||;s|/.*||' | sort -u | wc -l`. The two numbers
were wrong (149 and 24) and the second ruler didn't even exist — it's the same class that
[`audits/2026-08-14-afirmacoes-de-estado.md`](audits/2026-08-14-afirmacoes-de-estado.md)
catalogue. It exists because the documentation has grown without a point
input: without this index, human and agent cannot find what has already been decided and
rewrite over it.

**Precedence rule when two docs disagree:**
`CLAUDE.md` (doctrine) > `docs/specs/` (technical contract) > `docs/prd/` (intent) >
`HANDOFF-*.md` (session state) > README. If you find a discrepancy, correct the source
of lowest precedence and register.

---

## 1. Start here

| Doc | For what |
|---|---|
| [`README.md`](../README.md) | What it is, local development, branding, deployment (English) |
| [`VISION.md`](../VISION.md) | Positioning, why self-host, who for |
| [`ARCHITECTURE.md`](../ARCHITECTURE.md) | Architecture in 1 page |
| [`AGENTS.md`](../AGENTS.md) | Contract for code agents (any tool) |
| [`CLAUDE.md`](../CLAUDE.md) | **Non-negotiable doctrine.** Conventions, anti-patterns, Definition of Done |
| [`CONTRIBUTING.md`](../CONTRIBUTING.md) | How to contribute |
| [`docs/apostila-contribuidor.md`](apostila-contribuidor.md) | **Step-by-step handout for laypeople (and their AI):** install the tools, upload the local environment, develop, test with Playwright and open the PR |
| [`CHANGELOG.md`](../CHANGELOG.md) | Changes by version (SemVer). **Whoever runs VPS reads before `update.sh`** — changes that require manual action appear under "⚠️ Requires attention" |
| [`docs/current-state.md`](current-state.md) | **What is ready, incomplete and broken today** |
| [`.agents/skills/`](../.agents/skills/deskcomm-instalar/SKILL.md) | **Wizard Guides** — install, set up client by niche, metrics, prompt, contribute. Skills read by Claude Code, Codex, Cursor, OpenCode and Antigravity (not to be confused with the *Skills* of the AI agent, on the AI › Skills screen) |

## 2. Product and intent

| Doc | Content |
|---|---|
| [`prd/00-prd-master.md`](prd/00-prd-master.md) | Master PRD — vision, MVP scope, KPIs, constraints |
| [`prd/01-prd-platform-base.md`](prd/01-prd-platform-base.md) | Auth, tenancy, RBAC, framework LGPD |
| [`prd/02-prd-customer-360.md`](prd/02-prd-customer-360.md) | Customer 360 + deterministic identity resolution |
| [`prd/03-prd-whatsapp-waha.md`](prd/03-prd-whatsapp-waha.md) | Channel WhatsApp, anti-ban, 24h window |
| [`prd/04-prd-pipeline-attendance.md`](prd/04-prd-pipeline-attendance.md) | Kanban, service, tickets, handoff |
| [`prd/05-prd-ai-rag-handoff.md`](prd/05-prd-ai-rag-handoff.md) | Conversational AI, RAG by tenant, sentiment |
| [`prd/06-prd-nuvemshop-lgpd.md`](prd/06-prd-nuvemshop-lgpd.md) | Integration Nuvemshop + webhooks LGPD |
| [`business-rules/00-business-rules-catalog.md`](business-rules/00-business-rules-catalog.md) | **Business rules catalog** — source of truth outside the code |
| [`features/atendimento-alerta-humano-nome-informado.md`](features/atendimento-alerta-humano-nome-informado.md) | Internal notice for transfer episode and opt-in to fill in empty name with test limits |
| [`features/feature-a-leadsubmitted-ctwa.md`](features/feature-a-leadsubmitted-ctwa.md) | Feature A toll: LeadSubmitted per click CTWA received, fork evidence and pending upstream validations |
| [`presentation/pitch-deck.md`](presentation/pitch-deck.md) | Pitch |

## 3. Technical contract (specs)

They detail exact SQL schema and payloads. **Consult before modeling anything.**

| Spec | Domain |
|---|---|
| [`specs/01`](specs/01-spec-platform-base.md) | Base platform — tenancy, RLS, RBAC, API, audit |
| [`specs/02`](specs/02-spec-customer-360.md) | Customer 360 |
| [`specs/03`](specs/03-spec-whatsapp-waha.md) | WAHA — outbound queue, warm-up, spinning, crons |
| [`specs/04`](specs/04-spec-pipeline-attendance.md) | Pipeline and service |
| [`specs/05`](specs/05-spec-ai-rag-handoff.md) | AI, RAG, handoff triggers |
| [`specs/catalogo-de-modelos-nativos.md`](specs/catalogo-de-modelos-nativos.md) | Daily discovery of OpenAI/Anthropic models, preservation of catalog choices and failures |
| [`specs/06`](specs/06-spec-nuvemshop-lgpd.md) | Nuvemshop + LGPD |
| [`specs/07`](specs/07-spec-events-workers.md) | **`event_log`, workers, atomic claim, backoff/DLQ** |
| [`specs/08`](specs/08-spec-deploy-observability.md) | Deployment and observability |
| [`specs/09`](specs/09-spec-frontend-backend-integration.md) | Front/back integration |
| [`specs/10`](specs/10-spec-ai-agents-runtime.md) | AI Agents Runtime |
| [`specs/11`](specs/11-spec-mcp-server-internal.md) | MCP internal server + tools catalog |
| [`specs/12`](specs/12-spec-ai-agents-ui.md) | AI Agents UI |
| [`specs/13`](specs/13-spec-governanca-atendimento.md) | Service governance (epic G1–G6) |
| [`specs/14`](specs/14-contrato-governanca-agentes-externos.md) | Contract for external AI agents |
| [`specs/15`](specs/15-spec-casos-humanos.md) | Human cases (AI delegates to human) |
| [`specs/16`](specs/16-spec-tres-papeis-do-agente.md) | **Three Agent Roles** — Chatter / Operator / Security |
| [`specs/17`](specs/17-spec-conversa-vira-lead.md) | **The conversation becomes a lead** — the link between service and CRM |
| [`specs/17`](specs/17-spec-indice-de-atrito.md) | **Friction Index** — measuring the purpose (lower friction on both sides), not the activity |
| [`specs/18`](specs/18-spec-voice-calls-wacalls.md) | Voice call WhatsApp (WaCalls) — draft, no dedicated sub-PRD |
| [`specs/extensoes-declarativas-v1.md`](specs/extensoes-declarativas-v1.md) | **Declarative Extensions v1** — Strict JSON package, catalog supported by installation owner, activation by organization, guide in CRM hub |
| [`integracao/webhooks-de-saida.md`](integracao/webhooks-de-saida.md) | Outgoing webhook on the receiving side: headers, signature with timestamp, delivery id, examples in Node and Python |
| [`integracao/mcp-oauth-por-contato.md`](integracao/mcp-oauth-por-contato.md) | Servers MCP per agent with OAuth per contact: registration, authorization link in the conversation, delegated writing, revocation and LGPD |
| [`specs/RECONCILIATION-LOG.md`](specs/RECONCILIATION-LOG.md) | Spec reconciliation log |

## 4. Doctrine and architecture

| Doc | Content |
|---|---|
| [`doctrine/sistema-vivo.md`](doctrine/sistema-vivo.md) | **Living System Doctrine — the LAW.** 7 invariants + time rule + Living System Checklist (DoD item 13) |
| [`doctrine/sistema-vivo/`](doctrine/sistema-vivo/README.md) | **Vivo System Manual** — 8 pluggable chapters (universal principle + reference application). The *why* of each invariant, and how to adopt the doctrine in another system |
| [`doctrine/restricao-de-canal.md`](doctrine/restricao-de-canal.md) | Self-restriction × hetero-restriction of external channels; derived parameter contract |
| [`doctrine/separacao-fala-e-operacao.md`](doctrine/separacao-fala-e-operacao.md) | Internal vocabulary never leaks to the customer |
| [`doctrine/packaging.md`](doctrine/packaging.md) | **Packaging Doctrine — the LAW.** 8 invariants + channel policy + release checklist (DoD item 15) |
| [`doctrine/prova-em-par.md`](doctrine/prova-em-par.md) | **Pair test — amendment to item 12 of the DoD.** Case of acceptance that involves AI agent measures screen + tool with the same raw text, and only counts when both agree |
| [`doctrine/destrutivo-pede-confirmacao.md`](doctrine/destrutivo-pede-confirmacao.md) | Destructive action asks for confirmation that **names the target** — two twin buttons, same contract |
| [`doctrine/extensoes.md`](doctrine/extensoes.md) | **Extensions Doctrine — the LAW.** Core × extension by the question "with zero activations does the common operation continue in one piece?" + 13 non-negotiables, with DEC-004 policies (DoD item 18) |
| [`specs/19`](specs/19-spec-console-de-agencia.md) | **Agency Console** — operate N client organizations; decided billing unit (retainer per customer operated). Law in [`doctrine/operacao-de-agentes.md`](doctrine/operacao-de-agentes.md) |
| [`adr/0001-packaging-e-distribuicao.md`](adr/0001-packaging-e-distribuicao.md) | Packaging ADR: namespace, the 3 packages, and what was rejected |
| [`adr/0002-tabelas-de-modulo-num-banco-so.md`](adr/0002-tabelas-de-modulo-num-banco-so.md) | **Accepted on 09/17/2026.** Optional module tables: a single database, `public`, created by fixed provisioning function when the module is installed |
| [`adr/0003-perfil-declarativo-v2-portas-nomeadas-e-vitrine.md`](adr/0003-perfil-declarativo-v2-portas-nomeadas-e-vitrine.md) | **Accepted on 09/17/2026.** Declarative profile v2 of extensions: named ports and store metadata in the catalog |
| [`adr/0004-cobranca-do-revendedor.md`](adr/0004-cobranca-do-revendedor.md) | **Accepted on 09/29/2026.** Dealer billing: the third axis of money — the owner of the installation charges the companies he serves; keyed core capacity, off by default; revises condition 2 of ADR-0002 just for this case |
| [`adr/0005-plataforma-de-modulos-de-terceiro.md`](adr/0005-plataforma-de-modulos-de-terceiro.md) | **Accepted on 10/14/2026** (choices 1–4 by recommendation, delegated by the owner; 5 remains open). Third-party module platform: the host compiles the declared schema, third-party code never enters the process. Wave 1a built on #2334 (migration 0611); what is missing, in the *Construction status* section. Spec: [`specs/modulos-dados-declarados-v1.md`](specs/modulos-dados-declarados-v1.md); proof case: [`research/modulos/pagamentos-e-fiscal.md`](research/modulos/pagamentos-e-fiscal.md) |
| [`adr/0006-app-no-celular-e-a-pwa-do-mesmo-next.md`](adr/0006-app-no-celular-e-a-pwa-do-mesmo-next.md) | **Accepted on 10/20/2026.** The app on the cell phone is the PWA installed from the same Next.js and the same routes `/app`: without native, without `/m/*`, without SW generator, without data on the device. Owner decisions (a)...(e) and phases F0–F4; changes the focus premise of [`design-system/screen-flow/07-responsive-strategy.md`](design-system/screen-flow/07-responsive-strategy.md) |
| [`architecture/agent-turn.html`](architecture/agent-turn.html) | Agent shift diagram (inbound → guardrails → outbound) |
| [`architecture/agenda-no-turno.md`](architecture/agenda-no-turno.md) | Source of local booking times, reread after actions and next shift records |
| [`architecture/remetente-do-lembrete.md`](architecture/remetente-do-lembrete.md) | Channel of reminders by service, origin of reservation, ambiguity and cycle of notices |
| [`specs/pre-go-live-whatsapp.md`](specs/pre-go-live-whatsapp.md) | WhatsApp test mode per channel: phone list, open to the public and compatibility with authorization by origin |
| [`specs/19`](specs/19-spec-console-de-agencia.md) | **Agency Console** — operate N client organizations; decided billing unit (retainer per customer operated). Law in [`doctrine/operacao-de-agentes.md`](doctrine/operacao-de-agentes.md) |
| [`architecture/pre-go-live-whatsapp.architecture.json`](architecture/pre-go-live-whatsapp.architecture.json) | Pre-go-live map, administrative configuration and shared gate |
| [`architecture/extensoes-declarativas.architecture.json`](architecture/extensoes-declarativas.architecture.json) | Living map of declarative extensions — admission, download, receipts, activation by organization and CRM guide |
| [`architecture/teto-de-orcamento.architecture.json`](architecture/teto-de-orcamento.architecture.json) | **Living map of the AI spending ceiling** — who feeds the gate, what the stop does NOT undo on its own, and the feedback loop (invariant 7) |
| [`release/teto-de-orcamento.md`](release/teto-de-orcamento.md) | **Release note for those who operate a VPS** — what changes, what to do (nothing), changing the label from R$ to US$ and how to turn on protection |
| [`research/architecture-diagrams.md`](research/architecture-diagrams.md) | Architectural diagrams |
| [`research/extensoes/`](research/extensoes/README.md) | Extensions platform — approved architecture, completed workbench and first integration tested on screen; accompanies PROG-021 |
| [`research/reference-synthesis.md`](research/reference-synthesis.md) | Architecture inherited from reference WAHA |
| [`research/followup-reference-mining.md`](research/followup-reference-mining.md) | Follow-up engine search |
| [`threat-model.md`](threat-model.md) | **Real self-host attack surface** |
| [`alertas-de-seguranca-triados.md`](alertas-de-seguranca-triados.md) | Reason for each **dismissed** alert on the GitHub dashboard, and what the class scan found the scanner doesn't see |

## 5. Design system

[`design-system/README.md`](design-system/README.md) is the entry point (v1.0, 5 choices
locked visuals: Sage palette, Atkinson Hyperlegible, airy density, Phosphor duotone,
IBM Plex Mono). Numbered `00`–`09`: overview, tokens, palette, typography, density,
iconography, components, motion, voice & tone, **anti-patterns**.
Screen flow at `design-system/screen-flow/` (journeys, clickflows, state machines,
accessibility).

## 6. Operate and install

| Doc | Content |
|---|---|
| [`SETUP.md`](SETUP.md) | Complete guide to env vars and local setup |
| [`deploy-selfhost/README.md`](deploy-selfhost/README.md) | Generic self-host |
| [`deploy-hostgator/README.md`](deploy-hostgator/README.md) | VPS HostGator (`install.sh`, `backup.sh`, `reset-mfa.sh`) |
| [`DEPLOY-CHECKLIST.md`](DEPLOY-CHECKLIST.md) | Deployment checklist |
| [`ATUALIZANDO.md`](ATUALIZANDO.md) | `update.sh`, `restore.sh`, `healthcheck.sh` |
| [`runbooks/deploy.md`](runbooks/deploy.md) | **Deploy in production — both compose `-f`, post-deploy verification** |
| [`runbooks/oracle-arm64.md`](runbooks/oracle-arm64.md) | **Oracle Ampere A1/Ubuntu** — VM ARM64, network, installation, update, backup and actual acceptance |
| [`runbooks/remediar-worker-congelado.md`](runbooks/remediar-worker-congelado.md) | **Incident: frozen worker** — diagnosis (`diagnostico.sh`), measured impact and the two remediation routes. **Not yet rehearsed** |
| [`runbooks/ativar-packaging.md`](runbooks/ativar-packaging.md) | **Activation of the packaging doctrine** — the 3 steps that do not fit in a PR (public package, mandatory check, first release) |
| [`runbooks/custo-e-cota-do-supabase.md`](runbooks/custo-e-cota-do-supabase.md) | **“My Supabase exceeded the quota”** — which of the quotas was exceeded and what appears on the screen and in the log (**§0**: database, storage, MAU, egress and log, with `arquivo:linha` in the code), how to measure the origin of consumption, the two queue intervals, the two tables that only grow, the “Log Ingestion Exceeded” warning (1 GB of log in free) and the outputs in order of cost (clear, paid plan, Supabase location) |
| [`runbooks/waha-hostgator.md`](runbooks/waha-hostgator.md) | WAHA runbook in production |
| [`runbooks/cloudpanel.md`](runbooks/cloudpanel.md) | **VPS that already has CloudPanel/Nginx on ports 80/443** — the external proxy mode of the kit, the fixed address for the host's Nginx and the 403 of the global webhook |
| [`saas/README.md`](saas/README.md) | **Resell as SaaS** — the installation owner’s journey, from the server to the first paying customer; model, owner panel, first customer, cost per customer |
| [`saas/cobranca.md`](saas/cobranca.md) | **Bill customers** — Stripe × Asaas, plans, testing and publishing, delay ruler, plan change, invoice, manual path |
| [`saas/contrato-e-lgpd.md`](saas/contrato-e-lgpd.md) | **Contract and LGPD with the end client** — controller × operator, clauses for the lawyer to review, international transfer by AI |
| [`saas/aulas/README.md`](saas/aulas/README.md) | **SaaS Path Lesson Roadmaps** — Five Lessons That Point to the Guides Above |
| [`saas/coolify.md`](saas/coolify.md) | **VPS with Coolify** — CRM and database (Supabase self-hosted) on the same VPS, behind the Coolify proxy; closed panel and accessed by tunnel; measured consumption |
| [`runbooks/ai-credentials-rotation.md`](runbooks/ai-credentials-rotation.md) | AI Credential Rotation |
| [`runbooks/css-personalizado.md`](runbooks/css-personalizado.md) | **Custom CSS that locked the screen** — `?sem_css=1` and `delete` in `platform_config` |
| [`../SECURITY.md`](../SECURITY.md) | Vulnerability Reporting Policy |

## 7. Testing and QA

| Doc | Content |
|---|---|
| [`testing/user-journey-map.md`](testing/user-journey-map.md) | **Mapa de jornadas vivo** — casos, prioridade `[P0]`, achados. Atualizar sempre |
| [`testing/HANDOFF-vps-qa.md`](testing/HANDOFF-vps-qa.md) | Receita do ambiente fresco estilo VPS |
| [`harness-audit.md`](harness-audit.md) | **Harness audit** — 20 items + maturity level |
| [`audits/2026-08-14-afirmacoes-de-estado.md`](audits/2026-08-14-afirmacoes-de-estado.md) | **393 state assertions measured against the source**, each with the command that responds to it. It is the dated portrait that supports the doctrine corrections of this date — reread the date before citing any number of it |
| [`audits/2026-08-14-alinhamento-stable-v1.3.0.md`](audits/2026-08-14-alinhamento-stable-v1.3.0.md) | What the `v1.3.0` tag — which is the kit that runs on the VPS, and not `main` — actually contains |
| [`../tests/e2e/README.md`](../tests/e2e/README.md) | How to run E2E |

## 8. Execution — plans, epics, handoffs

*Process* documentation. High turnover; treat it as a state, not a contract.

**Convention:** every `HANDOFF*.md` lives in [`handoffs/`](handoffs/), indexed
by [`handoffs/README.md`](handoffs/README.md) — closed or not. Until
September 2026 was worth "epic **alive** keeps HANDOFF at **root**", and the rule
did not hold: 12 files accumulated in the root and four carried identifier
production in a public repository (#638). The gate that prevents the return is
`tests/unit/handoff-na-raiz-nao-volta.test.ts`.

- [`handoffs/`](handoffs/) — **the entire** handoff file, with the index and convention in [`handoffs/README.md`](handoffs/README.md). How many: `git ls-files 'docs/handoffs/HANDOFF*.md' | wc -l` (20 on 2026-09-26), plus briefing, contract and `waves/`
- [`stories/`](stories/) — epics and stories (`epics/MASTER.md` = plan per epic/wave)
- [`superpowers/`](superpowers/) — `plans/` and `specs/` wave-dated, plus `handoffs/`
- [`growth/`](growth/) — material de crescimento · [`brand/`](brand/) — marca · [`white-label.md`](white-label.md) — branding and reselling guide (English)
- [`../plan/`](../plan/) — backlog do gov-loop (`features.json` 31/31, `phases.md`, `progress.md`)
- [`../loop/`](../loop/) — gov-loop machine (`LOOP.md`, `CHECKPOINT.md`, `checkpoints/G1..G6-report.md` + `.approved`)
- [`../tasks/todo.md`](../tasks/todo.md) — original build workflow (Phase 0 → PRD → specs)

## 9. Knowledge graph

`graphify-out/` — repository graph (7310 nodes, 17705 edges, 538 communities in the last
generation). Query via skill `graphify` before scanning raw code. `GRAPH_REPORT.md` brings
god nodes, hyperedges and communities. **Generated — do not edit.** ⚠️ Was generated against a tree
prior to v1.0.0; regenerate (`/graphify .`) before relying on fine detail.

---

## Known gaps for this index

- `docs/vendaval-fusion-plan.md` and `docs/vendaval-vps-deploy-comandos.md` refer to a
integration ("Vendaval") whose status is **TO BE CONFIRMED** — the README **no longer lists it** in
"Next", even though the trigger (`loop/checkpoints/G6.approved`) exists.
- `docs/diagrams/` does not have `.md` and has not been inventoried. `docs/evidence/` is visual evidence
(18 PNGs), not reading documentation.
- `docs/architecture/` brings together JSON maps and their available renders. Consult the
[map catalog](architecture/README.md) and the directory files; the count
changes with deliveries. The doctrine requires representing new parts and their relationships,
and `tests/unit/mapas-de-arquitetura.test.ts` checks the form and types of the runtime.
This gate alone does not prove that every functionality has a map.
- `docs/growth/` (3 docs) and `docs/brand/` (1) were not read in detail — sorted by
folder name, therefore **INFERRED**.

- [Administrative tracking per session](support-sessions.md) — authority, read-only, output, and contracts OAuth.
