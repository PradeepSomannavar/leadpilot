# BRIEFING — AI 360 in DeskcommCRM

> **Read this entire document before writing a line of code.** This document is the contract.
> Implementing without reading it will diverge from the team's work and be rejected during review.
>
> Branch: `feat/ia-360-mcp` · Base: `origin/main` = `687716a` · Conductor: "Assistant and Tests" terminal

---

## 1. Why we are doing this (the reason, not the task)

DeskcommCRM today has **an AI agent that knows how to talk, but doesn't know how to operate**.

It reads contacts and conversations, updates leads, asks for human help — and stops. The entire system that
keeps the customer alive (follow-up, cases, webhooks, automations, skills, proposals, knowledge,
attendants, organization memory) **exists in the database, runs in a worker, appears on screen — and is
invisible to the AI**.

Figures measured at `687716a`:

| Measure | Value |
|---|---|
| Tools in the MCP catalog | **16** (9 read, 6 write, 1 handoff) |
| Tables at `baseline.sql` | **~100** |
| Tables reachable by the 16 tools | **~8** |
| Follow-up tools (the anti-death doctrine) | **0** |
| Archive/terminate operations exposed to AI | **0** |
| Native engine tools invisible on screen | **7** |

The product is distributed as open source: **whoever installs it on a VPS receives exactly this**. An agent
that cannot schedule a follow-up cannot fulfill the system's mission.

### The mission, in one sentence

> A request has arrived — an interested lead or a user with a problem — and the system is
> **responsible for the request's entire timeline until resolution or closure
> declared by the lead.**

Source: `docs/doctrine/living-system.md`. **Read the entire doctrine before beginning.** This is not
an aspiration; it is an acceptance criterion.

---

## 2. The three pillars (the expected result)

**Pillar 1 — AI has hands.** Reading, writing, updating and archiving coverage of
service/support/sales flow resources: leads, agents, handoff, webhooks, skills,
proposals, follow-up, knowledge, pipelines, contacts, conversations, templates, memory, requests.

**Pillar 2 — the human has a dashboard.** Whoever configures the agent sees what each capability does,
what it touches, what it can damage, how often it has been used and with what results. Control,
observability and access must be sufficient to operate it confidently.

**Pillar 3 — everything in human language.** The target audience is the owner of a clinic, a store and a real estate agency.
He's not an engineer. `crm_move_lead_stage` in monospace font does not configure anything.

---

## 3. The four architectural decisions (approved — do not reopen)

### Decision 1 — Capability bundles, not 60 checkboxes

The limit of 20 tools per agent is **not arbitrary**: 60 tools in a prompt degrade model performance (wrong
choices, wasted context, hallucinated arguments), and 60 checkboxes overwhelm a nontechnical user's screen.

The solution is one layer above: **bundles by journey**. The human enables a bundle; the system resolves its
tools. Per-tool checkboxes remain available in "advanced mode".

### Decision 2 — Nothing is actually deleted

Where the spec says "delete", deliver **archive/terminate/anonymize**. Never
physical `DELETE` on customer data. Deleting leads cascades to messages and destroys history — that is
anti-pattern 7 in `CLAUDE.md`, and the repository's LGPD doctrine already requires anonymization.

For the user, the button is called "Archive" and has the expected effect. In the database, history
survives.

### Decision 3 — Labels are a layer, `name` is a contract

**Renaming existing tools is prohibited.** The `name` field is a wire contract: renaming breaks agents already published on
customers' VPSs and external MCP clients. Friendly names belong in a **presentation
layer** over the same catalog.

### Decision 4 — The tool never reimplements the business rule

There are ~140 routes in `app/api/v1/` that already contain the rules. A tool is a **thin facade**. Order of
preference, mandatory:

1. A function already exists in `lib/<dominio>/` → **call it**.
2. The rule is inside `app/api/v1/.../route.ts` → **extract it** to `lib/<dominio>/operations.ts`
and make `route.ts` call the extracted function. The existing route test is the safety net.
3. **Never duplicate SQL** between route and tool. If AI and human operate by different rules,
the system lies to one of the two.

Canonical signature of the extracted function:

```ts
export async function moverLeadDeEtapa(
  deps: { supabase: SupabaseClient; organizationId: string; actor: Actor; requestId: string },
  input: { leadId: string; stageId: string; expectedUpdatedAt?: string },
): Promise<{ lead: Lead; atividade: string }>
```

`deps` first, then `input`. Throws the repository's `ApiError`. Never reads `organization_id` from input.

---

## 4. The catalog contract (the format everyone follows)

File: `lib/mcp/tools/catalog.ts`. Every new entry follows this shape:

```ts
export type McpToolCategory = "read" | "write" | "handoff";  // MANTIDO — dirige scope/role
export type ToolRisk = "seguro" | "atencao" | "critico";
export type ToolBundle = "atender" | "vender" | "reter" | "escalar" | "organizar" | "evoluir";

export interface McpToolCatalogEntry {
  name: string;              // CONTRATO DE WIRE — imutável depois de publicado
  category: McpToolCategory; // dirige requiresScope/requiresRole — não é rótulo
  // `description` VIVIA AQUI e foi REMOVIDA em 2026-08-07: nenhum consumidor a
  // lia (a ponte do turno monta a do HANDLER) e 48 das 51 divergiam do que o
  // modelo recebia de verdade. O texto que vai ao modelo é a `description` de
  // `lib/mcp/tools/<dominio>.ts`, e não há cópia dele neste catálogo.

  // camada de apresentação (pilar 3) — vai para o HUMANO:
  rotulo: string;        // "Mover lead de etapa" — verbo no infinitivo, pt-BR
  explicacao: string;    // o que faz, em português de gente, >= 40 caracteres
  oQueToca: string;      // "Funil de vendas" — o recurso na linguagem do usuário
  risco: ToolRisk;
  pacotes: ToolBundle[]; // >= 1
}
```

### The six packages (journeys)

| Package | On-screen label | Contains |
|---|---|---|
| `atender` | Answer and respond | conversations, messages, contacts, knowledge, templates |
| `vender` | Sell and move the pipeline | leads, stages, score, orders, products |
| `reter` | Don't lose the customer | follow-up, risk, reactivation, checkpoints |
| `escalar` | Pass to a human | handoff, cases, attendants, assignment |
| `organizar` | Organize the operation | pipelines, stages, tags, team, webhooks, automations |
| `evoluir` | Learn and evolve | knowledge, skills, proposals, memory of the organization |

### The three levels of risk

| Risk | Means | Consequence on UI |
|---|---|---|
| `seguro` | just read, don't change anything | enters by package, without ceremony |
| `atencao` | writes in CRM, reversible via screen | enters by package, shows warning |
| `critico` | external effect or difficult to undo | **never enters a package alone** — requires explicit human marking |

`critico` includes: send message to client, trigger external webhook, archive/shut down,
approve flywheel proposal, change automation that runs alone.

### Writing rules for `rotulo` and `explicacao`

- **Infinitive verb**, no jargon. "Schedule return", not "Create followup enrollment".
- **Forbidden in human text**: `MCP`, `API`, `endpoint`, `payload`, `UUID`, `schema`, `query`,
`webhook` (use "automatic warning"), `enrollment`, `pointer`, table name, column name.
- A `explicacao` answers **"what happens when the AI uses this"**, not "what the code does".

This is checked mechanically. See section 6.

---

## 5. The live system gate (required by tool)

Before considering a tool ready, answer the 7 questions. This is not a formality — it separates
a connected capability from an isolated facade.

```
Living System Checklist — <nome da tool>
[ ] Quem me alimenta?           (aresta de entrada — fonte real, nunca do body)
[ ] Quem eu alimento?           (aresta de saída — a peça distribui)
[ ] Que atividade/log eu emito? (event_log / api_audit_log / crm_lead_activities)
[ ] Onde eu apareço na tela?    (timeline/insight — log só no banco é log morto)
[ ] Qual meu mecanismo anti-morte? (próximo passo garantido, ou N/A justificado)
[ ] Qual a continuidade IA<->humano? (payload nas duas direções, se toca handoff)
[ ] Atualizei o mapa vivo?      (docs/architecture/*.json + re-render)
```

**Attention — the comment is not the gate.** Write the checklist in a comment block at the top of the
file is documentation for humans. `typecheck` and `lint` pass with a fake comment inside.
Real enforcement is behavioral: see section 6.

Hard rule: **every writing tool emits visible activity.** If the tool moves the lead, it emits
`crm_lead_activities` via `lib/leads/activity-emitter.ts` — don't invent a new transmitter, and never use
string literal for the activity type (use the shared constant, see
`lib/leads/activity-vocabulary.ts`).

---

## 6. How do you prove you're ready

Nothing is declared ready without observed evidence. "I ran it and it passed" without pasted output does not count.

### Mandatory on every delivery

1. `pnpm typecheck` — zerado
2. `pnpm lint` — zerado
3. `pnpm test:unit` — green
4. `pnpm test:db` — green **if schema, RLS or activity issuance touched**
(`test:unit` DOES NOT include `tests/invariants/**` — conclude "everything is green" only with `test:unit`
it's fake green; invariants need Postgres real)
5. **E2E on screen with Playwright**, logged in as a real user. `curl` only as a diagnosis —
does not prove UX. Visual evidence saved.

### The invariant tests this epic adds

- `tests/unit/catalogo-tools-leigo-friendly.test.ts` **(already exists — Wave 0, green)** — fails if any input from
catalog has `rotulo` empty, `explicacao` < 40 chars, banned list jargon, `risco`
missing or `pacotes` empty. **This is the gate to pillar 3** — without it the rule rots in the first instance
  pressa.
- `tests/invariants/tool-de-escrita-emite-atividade.test.ts` — for every tool `category: "write"`,
runs the handler against real Postgres and checks that the line appeared in `api_audit_log`; to
those that play lead, check `crm_lead_activities`. **This is the gate of invariant 3** — and it is
behavioral, not textual.

**Sabotage the test before trusting it.** A test that never turns red proves nothing: break the
property on purpose, confirm that disapprove, undo. Without this step, you have a test that
luckily gets it right.

---

## 7. Banking and Distribution Rules (VPS)

This project is open-source and installed on third-party VPS. **Every schema change comes out in three
artifacts, always together:**

1. Migration versionada em `supabase/migrations/<timestamp>_<NNNN>_<slug>.sql` — idempotente
(`add column if not exists`, `create or replace function`), portable in pure `psql`, **without**
`BEGIN`/`COMMIT` explicit.
2. Idempotent, self-healing appendage at the end of `supabase/baseline.sql`, with labeled block
`-- ---- <coisa> (migration NNNN) ----`. **The self-host kit only applies the baseline.** Migration
What doesn't reach the baseline doesn't reach the customer.
3. Line in `supabase/migrations/MANIFEST.md` ("Applied" table) with what and why.

If the change adds a constraint, **correct/deduplicate the data BEFORE** creating the constraint —
otherwise the `update.sh` of a clone with dirty data breaks.

**The installation kit cannot break.** If you move `hostgator-setup-kit/`, validate with Postgres
disposable (`pgvector/pgvector:pg17`): `install` into a new database with `ON_ERROR_STOP=1`, and `update`
reapplying to an existing database without the flag. Both must pass.

---

## 8. Work hygiene

- **Branch:** work in the worktree that the Maestro indicates. Do not touch someone else's worktree, nor
dirty tree that is not yours (`git status` + `git worktree list` before).
- **Before you start**, update against `main`: `git fetch origin && git merge origin/main`.
Never `reset --hard` to "update" — it erases work.
- **Atomic commits**, one per milestone delivered, message `feat(ia-360): <slug>`.
- **No two implementers on the same worktree at the same time.** Read-only reviewers can.
- Every state assertion declares the **short SHA** and `git status`. Measuring against dirty disk is
measure against nothing.

---

## 9. Where to report

- **Progress, bug found, bug fixed** → `HANDOFF-ia-360.md` at the root of the worktree, with SHA
in each statement. Fed at **every** milestone, not at the end.
- **Maestro Status** → `lina ask "@Assistente e Testes" "<status>" --intent status`.
- **Stuck** → report what you tried and what you observed. Don't sit around waiting; bring the
problem already solved and a way forward.

**Bug found is to be fixed at the root cause**, not to be returned to the Maestro. Temporary Fix,
`try/catch` that swallows errors, or "I'm just going to silence this warning" are rejected in the review.

---

## 10. Out of scope (do not expand on your own)

- Change the RBAC permission model.
- Text the sending / anti-ban engine (`runBeforeSend` and the gate chain).
- MCP public to third parties.

If any of these become real blockages, **let the Maestro** know rather than resolve it yourself.
