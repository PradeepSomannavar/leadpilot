# Design — Agent Harness Evolution (epic in 5 phases)

**Data:** 2026-07-23
**Status:** Approved (master design). Each phase generates its own implementation plan.
**Scope:** Transform the AI agent into a complete and cohesive harness — single runtime, General Org Memory, installable Skills with marketplace, configurable Intent Router and Evolution Panel. Business objective: harness as moat — accumulation of customization and learning per tenant makes migration costly.

---

## Context (current state of the code)

- **Two runtimes coexist**, switched by `organizations.settings.ai_dispatch_mode`: the native runtime (`lib/ai/runtime/agent.ts`, single-turn, owner of RAG pgvector) and the **agent-engine** (`lib/agent-engine/`, port of Vendaval, active in production via `workers/agent-worker/main.ts`). Disjoint capabilities: RAG only in native; durable memory, situational skills, follow-up, guardrails and flywheel only in the engine.
- **Situational skills already work** (`lib/agent-engine/agent/skills.ts` + `skill_versions`/`skill_pointers`): deterministic matcher by keywords (and, optionally, by conversation or contact tag via `any_tags`), index in the cacheable stable prefix, body loaded on demand. Platform skills (`org_id null`) with override per tenant already exist in the schema — marketplace seed. What doesn't exist: package (`references/`, `assets/`), upload `.zip`, catalog UI.
- **Memory per lead exists** (`lead_checkpoints`, `lead_notes`, `lead_state`); **memory per org does not exist**.
- **Flywheel with human gate exists** (`lib/agent-engine/flywheel/live.ts`): judge evaluates real shifts, distiller proposes playbook bullets, owner approves on screen (`flywheel_distiller_proposals`, apply via `lib/ai/apply-proposal.ts`).
- **There is no routing by intent.** The agent's choice is `(org, channel_session)` + `priority` + `trigger_config` — `lib/agent-engine/agent/agent-config.ts` `loadPublishedAgentConfig`.
- **RAG pgvector** (`ai_chunks`, RPC `retrieve_top_k_chunks`, ingestion at `lib/ai/rag/` + `workers/rag-indexer.ts`) is consumed only by the native runtime.
- **Stable prefix is doctrine** (`lib/agent-engine/edge/llm/stable-prefix.ts`): everything that enters the permanent system prompt must be cacheable; per-lead content goes in the suffix.

## Recorded decisions

1. **Single runtime**: the agent-engine is the canonical harness. It absorbs RAG; the native runtime exits the execution path (Phase 0).
2. **Skills v1 without executable code**: `SKILL.md` + `references/` + `assets/`. Scripts only when there is a sandbox (outside this epic).
3. **Hybrid Org Memory**: curated parent document (style CLAUDE.md) + individual learning inputs (style MEMORY.md), both human versioned and approved.
4. **Delivery order**: Phase 0 → 1 → 2 → 3 → 4, each phase with stand-alone value; the final panel only reads artifacts that previous phases deposit.
5. **RAG as tool** (`search_knowledge`), not automatic injection at prompt — preserves the stable prefix and lets the agent decide when to fetch.

---

## Context layer architecture (the "embedding")

The system prompt assembly order for the shift is now:

```
PREFIXO ESTÁVEL (cacheável, muda só quando algo é publicado)
  1. Playbook de plataforma
  2. Memória Geral da Org  (doc-mãe + entradas ativas)      ← Fase 1
  3. Prompt do agent (ai_agent_versions.system_prompt)
  4. Índice de skills (name + description)                   ← já existe
SUFIXO POR-LEAD (muda a cada turno)
  5. Checkpoint + rolling_summary + lead_state + índice de notas
  6. Contexto do lead (get_lead_context)
  7. Corpos de skills casadas pelo matcher                    ← já existe
```

Load on demand beyond prompt: `search_knowledge` (RAG), `read_skill_reference` (skill references), `get_lead_note` (already exists). Everything read-only and whitelisted in the circuit breaker.

---

## Phase 0 — Convergence (single runtime)

- **Tool `search_knowledge`** in the agent-engine: receives `query`, embeds (`lib/ai/embed.ts`), calls `retrieve_top_k_chunks` with the agent's `active_kb_version_id` and the thresholds of `config` (`rag_top_k`, `rag_similarity_threshold`). Enter `READ_ONLY_TOOLS` of tool-breaker. Result includes citation metadata; When agent sends search-based message, quotes go to `messages.metadata.citations` (existing format of `lib/ai/citations/`).
- **Single Dispatch**: `ai_agent.dispatch_requested` is now consumed only by `agent-worker` (`lib/agent-engine/edge/crm/drain.ts`). The native dispatcher (`lib/ai/dispatcher/`) and `lib/ai/runtime/agent.ts` are removed from the hot path and marked as deprecated; physical removal in a later cycle. `ai_dispatch_mode` no longer exists as a runtime key (maintained only for the spec 14 external agents contract, which is another axis).
- **Agents `kind=rag_bot`** run on the engine with `search_knowledge` enabled by default.
- **What DOESN'T change**: RAG ingestion pipeline (`lib/ai/rag/`, `workers/rag-indexer.ts`), knowledge screens, BYOK credentials, budget (`ai_budgets`), engine handoff.
- **Acceptance criteria**: real end-to-end shift (WhatsApp → engine → response with knowledge citation) proven on screen; native runtime without traffic; RLS insulation test intact.

## Phase 1 — General Org Memory

- **Schema** (immutable-version pattern + repo pointer):
  - `org_memory_versions` — markdown parent document, immutable, `version_number`, `published_at`; active version pointer in own table `org_memory_pointers` (same pattern as `skill_pointers`).
  - `org_memory_entries` — individual learnings: `title`, `body`, `source` (`manual` | `flywheel`), `status` (`proposed` | `active` | `archived`), `proposal_id` (optional FK to `flywheel_distiller_proposals`), timestamps. RLS + `organization_id` in both.
- **Injection**: stable prefix layer 2 (see architecture above), assembled at `stable-prefix.ts`: healthy parent doc + compact rendered `active` inputs. New published version ⇒ new prefix ⇒ correct and cheap cache invalidation.
- **Flywheel → memory**: the distiller gains a second type of proposal (`target: org_memory`). The existing apply flow creates `org_memory_entry` with `status=active`. Nothing becomes behavior without human approval (maintained doctrine).
- **UI** `app/app/ai/memory`: document editor with version history and diff; timeline of entries (approve proposal, archive, create manual).
- **Acceptance criteria**: edit memory on screen → publish → next turn of ANY agent in the org reflects the rule (visible proof); The entry proposed by the flywheel appears in the timeline and only enters the prompt after approval.

## Phase 2 — Skills as installable package + marketplace

- **Package format**: directory with `SKILL.md` (frontmatter: `name`, `description`, `matcher.any_keywords`, `matcher.probe_keywords`) + `references/*.md` + `assets/*` (sendable media/documents). No executables.
- **Storage**: package files in private bucket `skill-assets` (`{org_id|platform}/{skill}/{version}/...`); `skill_versions` gets manifest columns (list of files, sizes, hashes). Body of the skill remains in the table (source of disclosure).
- **Upload `.zip`**: route `POST /api/v1/ai/skills/import` — unzip with limits (total size, number of files, whitelist extensions), validate frontmatter with Zod, create new `skill_version` (immutability preserved; re-upload = new version).
- **Layered load**: index in prefix and body-under-matcher already exist; new steps: read-only tool `read_skill_reference(skill, path)` (only reads skill references currently matched in the turn — no leakage between skills) and sending `assets/` via `send_message` with media (depends on Wave 0/2 of the multimodal epic for the media outbound path; if it is not ready yet, assets are behind the flag).
- **Marketplace**: UI `app/app/ai/skills` with two plans — "Installed" (from org) and "Catalog" (platform skills, `org_id null`). Install = create org pointer; Customize = fork for your own version (override that the schema already supports). Initial seed of factory skills by niche (e-commerce, clinics, real estate agencies).
- **Telemetry**: record skill activation per turn (skill, version, hard/probe trigger) — in its own table `skill_activations` (direct and cheap query via the Phase 4 panel; the aggregated `metrics` table does not provide granularity by skill/version).
- **Acceptance criteria**: upload a `.zip` on the screen → skill appears on the agent → message with keyword triggers the skill → response uses the content and (if applicable) sends an asset — everything proven on the screen; catalog skill installable and customizable in 2 clicks.

## Phase 3 — Intent Router

- **Schema**:
  - `ai_routers` — `organization_id`, `name`, `channel_session_id` (unique per session), `is_active`, `config` jsonb (`fallback_agent_id`, `classifier_model` default Haiku, `sticky` bool default true, `min_confidence`).
  - `ai_router_members` — `router_id`, `agent_id`, `intent_name`, `intent_description`, `examples text[]`, `position`.
  - Direct editable (no immutable versions in v1); mutations audited in `api_audit_log` like the others.
- **Runtime** (at `inbound_turn`, before `loadPublishedAgentConfig`):
  1. Existing guards first — `force_human`, `bot_silenced_until`, STOP/opt-out. Who asked for human is never classified.
  2. If the channel has an active router: classification with structured output (list of `intent_name` + descriptions + examples + option `none`), a cheap call, budgeted like the others (`run-model-call.ts`).
  3. **Stickiness**: conversation records `active_ai_agent_id`; subsequent rounds keep the agent without reclassifying, unless the classification (sample round/subject change heuristic) returns different intent with confidence ≥ `min_confidence`. Handoff/closure clears the assignment.
  4. `none` or low confidence → `fallback_agent_id`; router without fallback and without matching → without AI response (current agentless channel behavior).
- **Trigger**: channel with router ⇒ the link `channel_session_id` of the agent version is no longer required for router members (the router is the source of the trigger). Direct agent↔channel link remains for routerless channels.
- **Telemetry**: each decision recorded (router, intent detected, trust, agent chosen, sticky or reclassified) — auditable in the router UI and panel input.
- **UI** `app/app/ai/routers`: Router CRUD, channel selection, members with intent/description/examples, fallback, classification test ("paste a message, see who it would go to").
- **Acceptance criteria**: two different intentions on the same channel routing to different agents, proven on the screen with the decision log visible; An ongoing conversation does not change agents without a real change of subject.

## Phase 4 — Evolution Panel

> **COMPLETED on 2026-07-27** (plan `docs/superpowers/plans/2026-07-27-harness-phase4-dashboard-evolution.md`, 7 tasks). Delivered: `knowledge_searches` (migration 0086) + telemetry on `searchKnowledge`, the pipeline bridge no longer a stub, the pure aggregator `lib/ai/evolution/aggregate.ts`, the route `GET /api/v1/ai/evolution` and the screen `app/app/ai/evolution`.
>
> **Three items in this section were OFF, by registered decision** (not due to forgetfulness):
> - **judge verdicts over time** — the verdict is on evaluation dataset, not on actual tenant conversation; next to "business won" it would be read as business results;
> - **automatic before/after comparison** — the timeline marks the dates and the owner compares them on the graphs; a "12% improvement" over thirty conversations would be a number that lies with the appearance of rigor;
> - **executed follow-ups** — `followup_enrollment_events` has no readable execution event, and the section itself prohibits new collector.
>
> Detail of what was proven (and by what path) in `HANDOFF-harness-evolution.md`.

Reading of artifacts deposited by previous phases — no new collection system beyond what has already been instrumented:

- **Learning timeline**: memory entries created/approved (Phase 1), flywheel proposals applied (existing), skills installed/updated (Phase 2).
- **Activity**: skill activations per period, routing decisions by intention, knowledge searches, follow-ups executed.
- **Quality and result**: judge's verdicts over time (`flywheel_judge_verdicts`), handoff rate, pipeline `lead_state` (won/lost), cost per conversation (`llm_calls`/`metrics`).
- **UI** `app/app/ai/evolution` (or "Evolution" tab within the agent): summary cards + timeline + trend graphs. Before/after comparisons anchored in the dates of application of proposals/memories.
- **Acceptance criteria**: a tenant can answer on the screen, without help, "what did my agent learn this month and what improved?".

---

## Transversal (valid for every phase)

- **Migrations**: versioned file in `supabase/migrations/` + idempotent appendix in `baseline.sql` + line in MANIFEST (repo doctrine). Never schema without migration.
- **Multi-tenancy**: `organization_id` + RLS on every new table; insulation test on the IC.
- **Immediate testing per piece (mandatory epic protocol)**: no testing until the end of the phase. Each frontend piece is tested Playwright on the spot — clicking the actual buttons — and also evaluated in EXPERIENCE (is it complete? is it clear? does the lay user understand what it is?); any "no" generates immediate correction before moving forward. Each backend piece is functionally tested on the spot; Broke, fix it right away. Front+back parts are tested integrated in the same scheme.
- **Handoff live doc**: `HANDOFF-harness-evolution.md` at the root, constantly fed — progress, tests run, bugs found and fixed, what was left behind, what was added, current state of development. Read at the beginning of every session.
- **Visible proof**: each phase closes with a real on-screen demonstration (repo protocol), not just tests.
- **Zod** on all external input (skill upload, router config, memory editing). Audit log on every mutation.
- **Outside the scope of this epic**: executable scripts in skills (needs sandbox), routing between different channels on the same router (1 router = 1 channel_session in v1), CSAT feedback from the end client (the v1 panel uses existing signals).
