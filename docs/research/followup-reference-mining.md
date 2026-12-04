# Phase 0 — Mining references for the follow-up system

> Input for the design of the intelligent follow-up system (flow builder + queue + selector in the agent).
> Repos mined: odysseus, hermes-agent, openclaw, tomikcrm (real builder v1).
> Date: 2026-07-21.

## 1. Odysseus (`~/Downloads/odysseus`)

**TL;DR:** complete and mature scheduler in `src/task_scheduler.py` (class `TaskScheduler`). Hybrid model: cron (croniter) + recurrence wall-clock daily/weekly/monthly + one-shot (`once`) + trigger by event count. Persistence SQLAlchemy, explicit recovery from zombies on boot. LLM schedule via tool `manage_tasks`.

### Stealable patterns
1. **Datetime as separate user-role message** to not invalidate prompt cache in recurring jobs (`task_scheduler.py:1578-1587`) — system prompt remains byte-identical. (Deskcomm already does the equivalent in `followup-turn.ts`: temporal block in the suffix.)
2. **Zombie recovery at boot**: runs left at `running`/`queued` due to crash become `aborted`; `next_run` expired are pushed to `now+60s` (`start()`, lines 447-496) — prevents post-restart burst.
3. **Golden invariant: advance `next_run` even on error/no-op/cancel** — broken task never busy-loops the scheduler (4 distinct paths guarantee this).
4. **Adaptive Polling**: sleep = distance to next `next_run`, ceiling 60s, floor 1s — fixes classic fixed tick delay.
5. **TaskDeferred with backoff** (20→40min) as a distinct error postponement mechanism.
6. **Foreground gating**: background tasks give way to the active user and are rescheduled (+15min).
7. **Recovery in new DB session when error-path commit fails** — rare for anyone to cover this case.
8. **History per execution** (`TaskRun`: status, result, error, tokens, steps JSON, model) with cascade — observability of each shot.
9. **Thread `then_task_id` with cycle detection** (`_has_chain_cycle`).

### Traps
1. **No conversational context rehydration**: each shot assembles the messages from scratch; `session_id` is just an output destination. State between runs depends on tools (notes/memory). Expectation prank.
2. **Timezone conversion delegated to LLM** (`scheduled_time` must arrive in UTC; the model converts) — weak model = silent wrong time. We validate server-side.
3. **Two parallel scheduling subsystems** (ScheduledTask vs. Note.due_date/calendar) — easy to duplicate reminder. Lesson: ONE scheduling gateway.
4. **Hard-coded serial competition** (Semaphore(1)) — long task blocks the entire queue.
5. **UTC-naive throughout the DB** — works because it is a single-file discipline; fragile outside of it.
6. **JSON ping status on filesystem** — does not survive ephemeral container; a global file was even leaked among users.

Arquivos-chave: `src/task_scheduler.py`, `src/event_bus.py`, `src/tools/system.py`, `src/tool_schemas.py`, `core/database.py`.

## 2. Hermes-agent (`~/hermes-agent`)

**TL;DR:** 2-axis cron — store/execution (`cron/jobs.py` + `cron/scheduler.py`) and pluggable trigger (`cron/scheduler_provider.py`). Persistence at `~/.hermes/cron/jobs.json` (fsync + atomic_replace + flock, corruption auto-repair). 60s ticker. The agent creates its own crons via the unique tool `cronjob` (action-oriented). Deliberate **at-most-once** semantics.

### Stealable patterns
1. **At-most-once via advance-before-run**: pushes `next_run_at` under lock BEFORE executing — accepts losing 1 run in a crash instead of triggering burst (the exact opposite of the post-restart burst bug).
2. **Claim with TTL derived from timeout** (`run_claim`/`fire_claim` CAS) for dedup between processes/machines without external coordination; claim future-dated is treated as stale (clock skew).
3. **Backlog collapse**: delayed job triggers 1× and fast-forwards to the next future occurrence — never accumulates triggers.
4. **Snapshot of provider/model in create** — "unpinned" job fails closed if the global default changes later (drift-guard).
5. **Delivery error separated from run error** (`last_delivery_error`) — delivery failure cannot be confused with agent failure.
6. **Session seeding / attach_to_session**: cron delivery becomes responsive — the user's response falls into a session that already contains the follow-up brief. It's the Hermes version of our "user responds to the follow-up and the agent doesn't know what it's about" problem.
7. **Foot-gun guard at create-time**: `lifecycle_guard` bans cron that restarts the gateway itself (SIGTERM-respawn loop); prompt-injection scan in 2 tiers (strict on user prompt, loose on mounted prompt); Credentials anti-exfil scan.
8. **Origin payload**: the job stores `{platform, chat_id, thread_id, user_id}` — trusted source delivery routing, captured from the runtime at creation (never from the model). Same principle as our `schedule_followup`.
9. **Dangerous-anti-silence guard**: recurrent whose `compute_next_run` failure is NOT silently disabled — becomes `state="error"` but remains enabled, visible.

### Traps
1. **No retry/backoff/dead-letter** — failure = log and follow. (Our `cron_jobs` already has attempts/backoff — keep.)
2. **`parse_duration` only accepts m/h/d** — "call me in 2 months" has no unit; need to turn hours or ISO. Lesson: accept absolute ISO-8601 as the canonical format of the tool (as our `promised_at` already does).
3. **Context isolated by default** — conversational follow-up requires `attach_to_session=True` opt-in, easy to forget. Our default should be the opposite: follow-up ALWAYS rehydrates.
4. **Global single JSON** as store — corruption blast-radius; we have Postgres.
5. **TZ recompute does not distinguish DST from host migration** — may skip occurrence on a DST boundary (trade-off assumed).

Arquivos-chave: `cron/jobs.py`, `cron/scheduler.py`, `cron/scheduler_provider.py`, `tools/cronjob_tools.py`, `lifecycle_guard.py`.

## 3. OpenClaw (`~/Downloads/openclaw`)

**TL;DR:** the most sophisticated cron of the three. Lives in `src/cron/**` (contracts + runtime), SQLite as store, single tool `cron` with discriminator action via RPC to the gateway. Schedule and payload are **separate discriminated unions** — "when it runs" (`at`/`every`/`cron`/`on-exit`) and "what it runs" (`systemEvent`/`agentTurn`/`command`/`script`) are orthogonal axes. Every run becomes a record at `task_runs` (retention 2000 rows/job).

### Stealable patterns
1. **Schedule ⊥ payload as discriminated unions** — non-temporal event (`on-exit`) fits into the same abstraction returning `nextRunAtMs=undefined`. Direct mental model for our builder: wait node (when) ≠ action node (what).
2. **In-depth anti-double-fire (3 layers)**: pre-admission durable reservation (`queuedAtMs` persisted with rollback), in-process marker with `generation`, global concurrency cap (8). Survives restart AND module reload.
3. **Unattended run prompt in layers with explicit contract**: "your final reply IS the deliverable, not a plan; reply `HEARTBEAT_OK` if nothing to do; the scheduler owns the retry". Resolve the agent who responds "ok, I'll do it" to a scheduled shot.
4. **Fresh session that loads preferences but discards ambient context** — explicit list of fields "who am I" (thinking/model/label) vs "where I came from" (channel routing, elevation). The list IS the design.
5. **Structured retry classification** (`rate_limit|overloaded|network|timeout|server_error`) + staggered backoff `[30s,60s,5m,15m,60m]` indexed by `consecutiveErrors`; transient retry, permanent disable; **retry only before `executionStarted`** (afterwards, tools can have non-idempotent side-effects).
6. **Auto-limitation of privileges in create**: job created by the agent inherits at most the allowlist of tools from the creator; `command` payload is not even exposed to the agent tool (separate operator-admin surface).
7. **Startup-run-repair**: `runningAtMs` orphaned at boot turns into failed run (backoff/alert); overdue jobs are **rescheduled +2min**, not replayed in the connect window; durable ledger beats store write stale.
8. **Failure alerts with threshold + cooldown + destination separated** from successful delivery.
9. **Dynamic pacing**: the run can propose `next_check in:"30m"` with clamp at `pacing.min/max` — the AI adjusts its own cadence within tracks. **Centerpiece for our "smart wait".**
10. **Heartbeat ≠ cron**: recurring heartbeat in main session vs durable scheduler of discrete tasks with history; cron always defers heartbeat.

### Traps
1. **DOM/DOW in cron use OR, not AND** (Vixie behavior) — `0 9 15 * 1` fires on the 15th and every Monday.
2. **Timezone with different defaults**: cron without tz = host, `at` without tz = UTC. Easy to make mistakes; we have already forced explicit tz.
3. **Loose retry regex marked "context limit 512" as HTTP 5xx retryable** — classify structured error > message regex.
4. **Isolated session does not infer language/channel** — it needs to be included in the payload.
5. **Archiving session disables jobs bound and restoring DOES NOT re-enable it.**

Arquivos-chave: `src/cron/types.ts`, `src/cron/service/timer.ts`, `src/cron/isolated-agent/run.ts`, `src/agents/tools/cron-tool.ts`, `docs/automation/cron-jobs.md`.

## 4. TomikCRM (`~/Downloads/tomikcrm`) — the real v1

**TL;DR:** there is no ONE follow-up system in Tomik — there are THREE engines coexisting (Visual Flow Builder, Linear Sequences, Agent Silence+Demand), with three clocks (`next_eval_at`, `next_run_at`, `run_at`), three crons and three status tables. Flow Builder delegates sending to Sequences via RPC. This triple coupling is the root anti-pattern.

### What v1 got right (promote in redesign)
1. **Line state + absolute timestamp + polling by cron** (`followup_lead_executions.next_eval_at`, worker step-per-tick every 2 min) — the only model robust to long timescales by design. A 90 day wait is just a timestamp.
2. **Idempotent Enrollment by unique partial index** (`(flow_id, lead_id) WHERE active`) — 1 active execution per lead/flow.
3. **Immutable log of execution events** (`followup_execution_events`) — audit of the path taken.
4. **Handoff policy per flow** (`pause|cancel|allow`) and **3-level window inheritance** (node → step → sequence) — good concepts, flawed execution.

### The 3 root causes of "robotic and error in long deadlines"
- **(a) WhatsApp 24-hour window ignored in SCHEDULING.** The long wait expires, but the window has closed: session text is **silently discarded** (`window_closed_text_not_allowed`) and media goes into **infinite retry every 5 min** "until the window opens" — which never opens for silent lead. Eternal orphan job.
- **(b) "IA Classifies" node without grace period.** If there is no inbound message at the time of evaluation, returns `no_reply_fallback` immediately (confidence 1) — the lead is classified as "unanswered" seconds after triggering, unless the author remembers to put a Wait node first. Robotic by construction.
- **(c) Stuck states without consumer.** Pause due to handoff arrow `next_eval_at=null` with `cancel_reason='human_handoff_active'` — **that no worker reads**. Human closes the conversation and the flow is paused forever. Ditto: analyzer with OpenAI chronically out = ceilingless retry loop.

### Other documented weaknesses
- Flow Builder Schema **outside migrations** (files `UPDATE-vNNN-CLIENTE-SQL.md` manually applied by client) → drift between orgs; the structural cause of "there was an error in some orgs and not in others".
- Demand ("call me in X days"): reasonable deterministic regex parser, but **no maximum horizon or past date validation**; two different time anchors in the same parser; `America/Sao_Paulo`hardcoded; spindle re-implemented by hand in 2 places.
- Idempotency of action by **SELECT in event log** (race window) instead of constraint; optimistic claim for matching `updated_at` instead of `FOR UPDATE SKIP LOCKED`; lease (5 min) > tick (2 min).
- `isWithinBusinessHours` with `catch → return true` — **open fault**: invalid zone trips out of time.
- `node_type`/`condition_type` as free text **without CHECK** — invalid node only explodes at runtime in the worker.
- `agent_scheduled_steps` without unique index — accepts duplicate appointments.

Anchor files: `supabase/functions/followup-flow-worker/`, `followup-sequence-engine/step-executor.ts`, `followup-response-analyzer/`, `tenant-mcp/index.ts:537-689,6895-7016`, `src/lib/followup-schedule-policy.ts`.

## Synthesis for design

**What Deskcomm already has that the 4 repos validate:** `cron_jobs` (at/every/cron + tz + stagger + backoff) ≅ discriminated union of openclaw schedule; `schedule_followup` with min/max window via knobs = the horizon validation that Tomik lacked; `followup_turn` with temporal re-entry block = the re-hydration that odysseus/hermes DO NOT do; before-send guardrails + pacing = the window awareness that Tomik was missing.

**Decisions extracted from mining:**
1. **ONE engine, ONE clock.** Everything (silence, demand, flow) is the same graph with the same enrollment; no parallel engines (Tomik's anti-root pattern, echoed in odysseus with its 2 subsystems).
2. **Online status + absolute `next_eval_at` + polling** (standard validated in Tomik flow-worker) with **`FOR UPDATE SKIP LOCKED`** in the claim (corrects the weakness of the optimistic claim).
3. **At-most-once for sending to lead** (hermes: advance-before-run; openclaw: retry only before side-effects): duplicate follow-up message is worse than lost message — burst = ban.
4. **Scaled backoff + dead-letter + alert** (openclaw `[30s,60s,5m,15m,60m]` + failure alert with cooldown; our `agent_inbox_items` is the target) — never infinite retry (Tomik) nor zero retry (hermes).
5. **24h window awareness ON SCHEDULE**: wait node that crosses window requires declared fallback (approved template / reentry copy); validation in the PUBLISH of the flow, not in the trigger.
6. **Grace structural period in "IA Classifica"**: the node waits for response OR explicit timeout — never classifies at time zero.
7. **Every paused state has a resume consumer**: handoff resumes by event (conversation closure → event_log → worker); zero orphan states.
8. **Smart wait = clamp pacing** (openclaw `next_check` + `pacing.min/max`): the AI proposes the moment within configured tracks.
9. **Zumbi-repair at boot/tick** (odysseus/openclaw): orphaned runs become explicit failure; expired items do not burst (hermes backlog collapse).
10. **Immutable versioned flows** (`*_versions` + `*_pointers`, harness default): lead in flight remains in the version in which it entered; `node_type` with CHECK; TODO schema in migrations (never Tomik's manual drift).
11. **Datetime outside system prompt** (odysseus/our followup-turn): time block in suffix, cache preserved.
12. **Scheduling tool validates server-side** (never delegate tz conversion to the model — odysseus trap); Absolute ISO-8601 as canonical format.
