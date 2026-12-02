# Agent shift latency measurement (#1099)

This issue is the measurement that authorizes (or vetoes) the proposed fourth latency change
in PR #849. **No shipping behavior changes were made this round.**

## 1. What was measured

The path of a message from the client to the first bubble has two parts: the **wait
before the turn** (debounce + drain queue) and the **turn itself** (`executarTurnoDoAgente`,
`lib/agent-engine/agent/inbound-turn.ts`). Instrumentation points:

| Phase | Where is it in the code | Instrumentation |
|---|---|---|
| Waiting before shift | `event_log.created_at` → `job_queue.run_after` (debounce `INBOUND_DEBOUNCE_MS`, `lib/agent-engine/env.ts`) → `job_queue.locked_at` (drain claim, idle tick `CRM_DRAIN_IDLE_INTERVAL_MS`) | only the time columns in the tables; **not instrumented by log** (see NOT MEASURED) |
| Auxiliary classifiers (stage + jailbreak + Jev) | `Promise.all` from `classifyStage`, `classifyJailbreak` and `perguntaAoJev` into `executarTurnoDoAgente` | field `classificadores_ms` in log `turno do agente concluído` (#1099) |
| Call to Model (LLM) | `lib/agent-engine/edge/llm/run-model-call.ts` | `llm_calls.latency_ms` per call; `latency_ms` also returns in `BotResponse` (`lib/ai/types.ts`) |
| Human pause (delay before 1st bubble) | `esperarComoHumano` in `lib/agent-engine/agent/atraso-humano.ts` | log `atraso humano antes da 1ª bolha` with `atraso_ms`; discounts `processamentoMs` (processing BEFORE 1st bubble, #849) |
| Anti-ban Throttle between bubbles/uploads | `runBeforeSend` in `lib/agent-engine/guardrails/before-send.ts` (the `sleep` of `throttleWaitMs`) and `decidePacing` in `lib/agent-engine/pacing/engine.ts` | `waitMs = max(0, throttleMs + jitter - (now - lastSentAt))`; not logged in by submission |
| Queue flow (batch) | `runDrainLoop` in `lib/agent-engine/edge/crm/drain.ts` (comparison with `knobs.batchSize`) | full batch does not wait for idle tick |
| Full shift | from `inicioDoProcessamento` to the end of `executarTurnoDoAgente` | field `duracao_do_turno_ms` in log `turno do agente concluído` (#1099) |

Beware of two name traps:

- `agent_turn_traces.latency_ms` (recorded by `registrarTracoDoTurno`, `lib/agent-engine/agent/traco-do-turno.ts`) is `max(llm_calls.latency_ms)` of the job: the **slowest** LLM call, not the shift total. Do not use it as `T_total`.
- `duracao_do_turno_ms` includes human pause and throttle; `processamentoMs` (the #849 discount) is just the processing before the 1st bubble. They are different numbers.

## 2. Methodology

1. Collect, in installation with a real load of WhatsApp, for **at least 7 days**:
   - log `turno do agente concluído` (`duracao_do_turno_ms`, `classificadores_ms`) + `atraso humano antes da 1ª bolha` (`atraso_ms`);
   - `llm_calls.latency_ms` (model) and `duracao_ms` of tools in the trace;
   - `event_log.created_at`, `job_queue.run_after` and `job_queue.locked_at` of inbound jobs (query, not log).
2. Decompose each message into:
   - `T_debounce = job_queue.run_after - event_log.created_at`
   - `T_fila = job_queue.locked_at - job_queue.run_after` (waiting for drain claim)
   - `T_classif = classificadores_ms`
   - `T_llm = soma de llm_calls.latency_ms do job`
   - `T_pausa = atraso_ms logado`
   - `T_throttle = soma do throttleWaitMs no turno` (not logged in today — needs instrumentation before measuring)
   - `T_turno = duracao_do_turno_ms`
   - `T_total = T_debounce + T_fila + T_turno`
3. Calculate p50/p95/p99 of each component and the fraction of `T_total` that each one represents.

The `turno do agente concluído` log only comes out on the path where the shift normally ends;
turn vetoed, in handoff or with error does not issue it, and is left out of the sample.

## 3. Measurement table

With no real load of WhatsApp available this round, **the table is left empty on purpose**.
Fill in measured numbers; Made up number is the worst possible outcome here.

| Component | p50 (ms) | p95 (ms) | p99 (ms) | % of total | n |
|---|---:|---:|---:|---:|---:|
| Debounce (`T_debounce`) | — | — | — | — | 0 |
| Fila do drain (`T_fila`) | — | — | — | — | 0 |
| Classificadores (paralelo) | — | — | — | — | 0 |
| LLM (`llm_calls.latency_ms`) | — | — | — | — | 0 |
| Pausa humana (`atraso_ms`) | — | — | — | — | 0 |
| Throttle anti-ban entre envios | — | — | — | — | 0 |
| **Total (`T_total`)** | — | — | — | 100% | 0 |

## 4. The fourth change account (issue #1099)

The fourth change to PR #849, according to the issue, are two pattern changes due to latency:

1. **`INBOUND_DEBOUNCE_MS` 8000 → 4000.** Responds closer to the burst; the comment at `lib/agent-engine/env.ts` says why the number is 8000 (responding in bursts is a ban trigger).
2. **`CRM_DRAIN_IDLE_INTERVAL_MS` 15000 → 2000.** The idle tick makes two `update` (reaper + claim): from ~11,520 to ~86,400 queries per day in an unattended installation (account, not measurement; see issue #258 about egress).

**Authorization condition (to be checked with the numbers in the table):**

- `T_debounce` and `T_fila` together account for a relevant fraction of `T_total` (without decomposition it is not known which of the two exchanges accounts for the improvement);
- the debounce change brings a ceiling to the sliding window and preserves the exclusion of waiting jobs from #830 (`not (payload ? 'held_run_after')` in `drain.ts`), proven by invariant in `pnpm test:db`;
- anti-ban warning continues at `env.ts` if the number changes.

### Additional proposal (not requested by the issue)

The throttle between sends could stop sleeping when `now - lastSentAt` already covers
`throttleMs + jitter` (change the fixed pattern to elapsed time). To evaluate:

- distribution of `now - lastSentAt` at the time of sending;
- fraction of shipments where `now - lastSentAt >= throttleMs + jitterMaxMs`;
- median gain ≥ 2× maximum jitter (`jitterMaxMs`, ≤ 800 ms by default) on ≥ 50% of shifts;
- no cases of `lastSentAt` null/stale in production (otherwise the throttle would turn to 0 by mistake).

Custo: risk of ban if `lastSentAt` is wrong (daemon vs. bank clock,
shared session, concurrent sending on the same number).

## 5. Decision of this round

**Do not touch.** The account will not close without the numbers in the table. Reduce debounce, idle tick
or throttle based on assumption would buy latency by paying with the customer channel
(ban) or with the bank quota.

Reopen when the table in section 3 is filled with actual load WhatsApp.
Until then, maintain current behavior.

## NOT MEASURED

- No latency was measured: the table is empty.
- New fields (`duracao_do_turno_ms`, `classificadores_ms`) were not observed reaching the log in a real shift.
- The wait before the turn (debounce + drain queue) **is not instrumented by this PR**: it can only be measured by query in `event_log`/`job_queue`.
- `throttleWaitMs` is not logged in by submission; `T_throttle` needs instrumentation before entering the table.
