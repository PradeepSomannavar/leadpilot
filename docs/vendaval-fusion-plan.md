# Vendaval → DeskcommCRM merger — execution briefing (Terminal B)

> Written by Maestro (grounded in real code from both repos, 2026-07-17). Terminal B executes;
> the Maestro monitors and COBRA proves real at each stage.

## 0. The rule that is worth more than anything (read 3x)

The previous project (Vendaval, `~/vendaval`) failed for ONE reason: everything was validated against tests,
mocks and replay data — **nothing against reality**. Green tests gave false confidence and a
hollow canvas passed for "ready". **DO NOT REPEAT THIS.**

**Main guideline (non-negotiable) for each advance:**
1. **Proof of reality, not testing.** Every step ends with OBSERVED evidence from the perspective
   from a USER: a real screen via **Playwright** against the running app, a real query via **MCP from the
   Supabase** against real data, a WhatsApp REAL message flowing. Unit test that only proves
   yourself does NOT count as progress.
2. **Zero fiction.** No "it should work", no mock that pretends to pass, no advancement on paper.
   If it doesn't really work and you don't SEE it work, you haven't progressed.
3. **Right repair, not patch.** Broke? Find the root cause and fix it. No silencing error.
4. **Visible, tangible, palpable progress.** At the end of EACH phase, the Maestro (and the owner) must
   being able to SEE the thing working — not read a report that it works.

## 1. Objective

**Just one repository: DeskcommCRM.** Total fusion of the Vendaval back-end (good, but never connected to
reality) inside DeskcommCRM (Next.js + TS + Supabase + WAHA + AI SDK — real CRM with live chat,
pipelines, multi-service, WhatsApp and a simple AI agent). Final target: **open-source CRM that
community runs on a VPS** (docker-compose). The Gale canvas is THROWN AWAY.

## 2. Why is it viable (same stack, sockets already exist)

The two are TypeScript + Postgres + WAHA + AI SDK Anthropic. Vendaval was ALREADY designed with the
DeskcommCRM as edge — the exact contract is at `~/vendaval/docs/specs/edge-contract.md` (reference
Deskcomm's actual files and lines). Since it is now ONE repo, the "two systems" machinery collapses into
internal calls.

**Fittings verified in the real Deskcomm code:**
- Sending: `app/api/v1/messages/_handler.ts` → `sendMessageHandler(supabase, ctx, input)` already inserts the
  message, send via WAHA, update status/conversation, issue `emit_event` + audit. `ctx.actor` could be
  `{type:'ai_agent'}`. **Vendaval's brain CALLS this function directly** (the guardrails/anti-ban run BEFORE).
- Input: WAHA → `event_log` (RPC `emit_event`). Deskcomm has a native dispatcher (`dispatchAgents`).
- Current agent (to be replaced): `lib/ai/runtime/agent.ts` (609 lines) + `lib/ai/runtime/tools.ts`.
- MCP / tools / context: `lib/mcp/server.ts` (this is where the missing `crm_reactivate_bot` tool comes in).
- Agent config UI (REPLACES the canvas): `app/app/ai/agents/[id]/page.tsx` + `_actions.ts`.
- Deploy: already have `Dockerfile` + `docker-compose.prod.yml` → add a service `worker`.
- Brain to port (from `~/vendaval/daemon/src/`): `agent/*` (inbound-turn, followup-turn, human-handoff),
  `guardrails/*`, `pacing/*` (anti-ban), `edge/llm/run-model-call.ts`, memory/RAG, playbook, `flywheel/`,
  eval (`~/vendaval/eval/`), optimizer (`~/vendaval/optimizer/` — GEPA).

## 3. Target architecture

`docker-compose`: **`web`** (Next.js: CRM + chat + agent UI) · **`worker`** (new: the 24/7 brain of
Vendaval — fila, cron/follow-up, watchdog, turnos, flywheel) · **`postgres`** · **`waha`**. Um host, `docker compose up`.
- Deskcomm's data model is CANONICAL: `organizations`/`contacts`/`conversations`/`messages`/
`channel_sessions`. The harness (lead_state, memory, guardrails, traces, flywheel) tables become
migrations in the SAME Supabase, keyed in these IDs. `orgs`/`leads` from Vendaval SOMEM.
- `worker` calls `sendMessageHandler` directly; `dispatchAgents` routes to the rich brain.

## 4. Phases — each one ends in a reality check

**Phase 0 — physical (mechanical) fusion.** Vendaval TS modules in repo (`lib/agent-engine/`), migrations from
harness in Supabase, service `worker` in compose, canvas removed. *Proof:* `docker compose up` goes up web+worker+db+waha;
the worker connects to Supabase and logs in "ready" (show via Playwright the home of the app on the air + MCP Supabase listing the new tables).

**Phase 1 — A REAL SHIFT end to end (the test that never happened).** WhatsApp real arrives → worker takes →
rich agent's turn with CORE guardrails (opt-out, disclosure, promise, anti-ban rhythm) → `sendMessageHandler`
→ response appears in Deskcomm's CHAT. *Proof:* you send a real WhatsApp to a connected number and SEE the
agent respond in chat (Playwright opening the conversation + MCP Supabase showing the outbound message with `sent_via='ai'`).
Without this really working, NOTHING moves forward.

**Phase 2 — continuity + real config.** Memory/RAG/follow-up in turn (using Deskcomm's real history) +
the actual settings (prompt/playbook, model, guardrails, sources) on screen `app/app/ai/agents/[id]`. *Proof:* Playwright
setting up a real agent and CHANGING behavior in a real conversation.

**Phase 3 — observability + live flywheel.** Traces/metrics screens such as Next.js routes over the bank; the
flywheel runs over REAL TRACES (live loop, not replay). *Proof:* a real trace of a real conversation appearing on the screen.

**Phase 4 — hardening VPS/open-source.** final compose, `.env.example`, installation docs, backup. *Proof:*
Upgrade from scratch to a clean VPS by just following the README and having an agent respond.

## 5. How to report to the Maestro

For each step completed: `lina ask "@Maestro" "<fase/etapa>: <o que está funcionando DE VERDADE> — evidência: <o que rodou/vi>" --intent status`.
It locked? `lina ask "@Maestro" "travado em <X>: <causa raiz> — preciso de <Y>" --intent status`. Never report "done"
no evidence observed. The Maestro will check you with `lina check` and ask for real proof.

## 6. Doutrinas a respeitar
- Do Deskcomm: siga o `CLAUDE.md`/`AGENTS.md`/MANIFEST do repo (migrations, RLS, LGPD nativa, multi-tenant).
- From Vendaval (which remain valid in the merger): org/tenant from a trusted source never from the body; opt-out/is_blocked
irrevocable; anti-ban before any submission; server-side credentials; PII out of log; every schema change = idempotent migration.
