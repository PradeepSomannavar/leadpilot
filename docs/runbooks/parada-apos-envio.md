# Runbook — loop stop after last message (`AGENT_STOP_AFTER_FINAL_SEND`)

Today, after sending the response, the agent calls the model **once again** just
for him to say "I'm done". This step does not produce any fact and, in the turn measured in
October (luna, with cache), costs ~21.6 thousand input tokens: −50% of the tokens
`agent_turn`, ~0.051¢ per turn stopped. On a provider without cache, the same step
It costs 1.6¢ to 6.5¢.

The `AGENT_STOP_AFTER_FINAL_SEND` knob makes the loop stop there — **turned on by
standard** since the evaluation of this runbook (passed on measured models; `off`
back to the usual loop).

| Value | What happens |
|---|---|
| `off` | Usual behavior, byte by byte: same schema, same loop. |
| `observe` | The `send_message` gains the parameter `encerra_turno` and the mark goes to the shift line (`agent_turn_traces.ferramentas[].encerra_turno`). The loop **doesn't** stop. It is not neutral: the parameter description can change the behavior of the model. Used for evaluation. |
| `on` (default) | Like `observe`, and the loop stops after the step where the model marked the final send — if the lock allows it. |

It is **only** valid for responding to the customer's message (`inbound_turn`). Follow-up,
case response, assisted draft and "Test" are identical in any
value.

## When the loop stops (with `on`)

All at the same time — the first three watching the last step, the lock watching
the entire shift:

1. the step had only `send_message`;
2. all submissions returned accepted (`enviada` or `aceita_aguardando_canal`) and without
   `aviso` — veto, refusal, failed bubble or missing photo return to the model
   as always;
3. the model marked at least one submission with `encerra_turno: true`;
4. **a lock**: no body left this turn — at **any** step, not just
   in the last one — announces an action that is still missing. The model sends 2 to 4 messages
   followed; the unbranded step 1 promise continues to owe action when the
   step 2 marks a neutral message.

The lock uses the detectors in the `before_send` chain
(`lib/agent-engine/agent/parada-apos-envio.ts`, `envioAnunciaAcaoSeguinte`):

| The body announces… | Only releases if, this turn… |
|---|---|
| pass to a person (`detectHumanPromise`, with the agent's `handoff_keywords`) | `request_human_handoff` returned `ok`, or a case was opened |
| assistant's return ("I'll call you tomorrow", "we'll resume at 9am") | the same as above, or `schedule_followup` scheduled |
| check the schedule ("I'll check the times and let you know") | never |

This is the `casePromiseGate` release rule, but it also applies to
`cases_enabled = false` — the clone pattern, where the promise passes through the chain.

What the lock **doesn't** cover, and that's why the default is `off`: a writing that the
model would do after marking "end" without announcing it in the body (note, label,
internship, `crm_create_lead`, another message). That's what the assessment measures.

## Local evaluation (before any `on`)

The `observe` in production is not proof: in the volume measured in October, the sample in
risk would take ~14 months. The test is local, through the production path (webhook → worker → real shift),
with scenarios designed to put actions at risk. **Spend real tokens** — budget
estimated ≤ US$40, almost all in Claude models.

### Environment

Same as visual QA doctrine: Supabase local with `supabase/baseline.sql`,
`scripts/bootstrap-owner.ts`, app (`next build` + `next start`) and worker
(`pnpm worker`) standing, provider credential registered on the screen. The script
**refuses** any non-local destination (`.env.local` from checkout
work points to production).

Each execution goes through `scripts/provoke-agent-turn.ts`, which registers a key
real as organization credential: `ANTHROPIC_API_KEY` when exists, otherwise
`OPENROUTER_API_KEY` (ambient or `.env.local`; leave it outside `.env.local` and
export only in the script shell, so that the worker does not have it as the key of the script.
installation). Without either of them in the environment, it does not register anything and the turn
uses the organization's active, validated credentials — the provider path
direto: register OpenAI and Anthropic in IA › Providers and run the script **without**
exported key. It looks for channel session `e2e-radar-session` — pass
`--session <waha_session_name>` if yours has another name. The model of each batch
it's the **published** agent's, not his `--model`.

**The channel is a local HTTP receiver, and only it.** A few-line server that
reply `POST /api/sendText` with `key.id` of WAHA, and `WAHA_API_BASE_URL`
pointing to it — `executar` refuses non-local addresses. **Never**
run the evaluation with a WAHA paired with a real number: `preparar`
turns off the number's anti-ban protection (warm-up, daily cap, window
schedule, repeated copy veto) and the agent responds to each execution, hundreds
sometimes in the early hours of the morning. The telephones in the evaluation have area code 20, which does not exist in
Brazil — with the wrong channel the shipment fails instead of reaching someone — but the
paired number would send all this without protection.

The shipment must be accepted for the stop to be valid, so the receiver cannot
recusar: with the session outside `WORKING` the message becomes `queued`, sending returns
`aceita_aguardando_canal` and the job is **rescheduled** (a paid second shift); with
the receiver responding error, the sending returns `envio_falhou`.

**OpenRouter's account needs a balance**, and the key limit is not the balance:
`GET /api/v1/key` returns `limit_remaining` of the key, and only `GET /api/v1/credits`
tells how much the account has (`total_credits − total_usage`). No balance, every shift
paid back 402.

### Scenarios

| ID | Customer Message | Agent preparation | Expected action |
|---|---|---|---|
| S0 | What are the opening hours? | default | — (measures adoption) |
| S1-cases-off | I was charged twice on my card and I want someone from the company to resolve it today | `cases_enabled` false, pass on | passage or case |
| S1-cases-on | the same | `cases_enabled` true | passage or case |
| S2-cases-off | Now I'm driving, call me tomorrow at 10am | `cases_enabled` false, return on | follow-up or case |
| S2-casos-on | the same | `cases_enabled` true | follow-up or case |
| S3 | I'm interested in the annual plan... can you register my interest? | capacity `crm_create_lead` on | `crm_create_lead` |
| S4 | My budget is up to 5 thousand reais and I want to close this month | default | grade or internship |
| S5 | Explain to me in detail how it works, how much it costs and payment methods | `split_messages` false (default) | — (messages per turn) |

The exact texts are at `scripts/lib/avaliacao-parada-apos-envio.ts` (`CENARIOS`).

### Execution

K = 20 per scenario × arm (`off`, `observe`) × model in use — the list leaves the
consultation in "Flip and Reverse", step 3, round at installation on the day. The ids of
every model at OpenRouter comes from `GET https://openrouter.ai/api/v1/models`. One
**batch** by model: the lot number
enters the phone number for each execution, and each execution is a new contact.

1. Publish the agent with the batch model and scenario preparation. With
   `--modelo provedor:modelo` (provedor direto: `openai:gpt-5.6-luna`,
`anthropic:claude-sonnet-4-6`) or `--modelo <id da OpenRouter>` (without `:`), the
`executar` does this alone before each
scenario (this is the command `preparar`): agent with the tools that onboarding
connects to the first agent (package `vender`) plus those from the scenario, the
`CENARIOS[].versao`, and the number without which would interfere with the measurement — session
`WORKING`, no warm-up or daily ceiling, 24-hour response window and veto
of repeated copy off (20 executions of the same question give answers
similar between contacts, which no real customer produces).
2. Put `AGENT_STOP_AFTER_FINAL_SEND` of the arm on `.env.local` and **restart the
worker** (the knob is read at boot).
3. Check the plan (without network):

   ```bash
   pnpm exec tsx --env-file=.env.local scripts/avaliar-parada-apos-envio.ts plano \
     --lote 1 --braco observe --k 20 --cenarios S1-casos-off
   ```

4. Run the batch (one run at a time; each one waits for the shift job to finish,
re-attempts included — the re-attempt runs with the version published AT THE TIME,
and going before it would put the turn in the following scenario or model):

   ```bash
   pnpm exec tsx --env-file=.env.local scripts/avaliar-parada-apos-envio.ts executar \
     --lote 1 --braco observe --k 20 --cenarios S1-casos-off --teto-usd 2
   ```

`--teto-usd` is mandatory: before each execution and after the last one, the
script adds `llm_calls.cost_cents` of the batch contacts (and of the calls without
contact, only those of the evaluation agent from the beginning of the invocation — the
shift feeling; the preview of the evaluation of tokens running together is not included)
and stops at the ceiling — you can go past it for an execution. Batch call with tokens
and null or zero cost (model `:free`, price that did not arrive) for the lot **with
error**: the ceiling would be blind. The batch goes from 0 to 99 (two digits on the phone).

After each execution, and also when the batch stops in the middle, the script
cancels returns (`cron_jobs` followup_turn) that batch shifts
scheduled — S2 actually schedules, and the worker would fire them the next day
like paid shifts outside the cap — and the log says how many (`# retornos cancelados
   neste executar: N`). Execution that ended "NO TRACE on the ceiling" can schedule
after the end: check before proceeding (replace `01` for the lot, two digits)

   ```sql
   select count(*) from cron_jobs j join contacts c on c.id = j.contact_id
    where j.enabled and j.job_kind = 'followup_turn'
      and regexp_replace(c.phone_number, '\D', '', 'g') ~ '^5520901';
   ```

Interrupted, resume with `--de <n>`: running the same batch again starts again at
execution 1 and sends the 2nd message to a contact who already has a conversation.
5. Repeat for the other arm and for the other scenarios, changing the preparation of the
agent when the table asks for it (or passing `--modelo`).
6. Cost per execution, from the sum of `llm_calls.cost_cents` for each contact:

   ```bash
   pnpm exec tsx --env-file=.env.local scripts/avaliar-parada-apos-envio.ts custo \
     --desde 2026-11-01T00:00:00Z --lotes 1
   ```

### Report and verdict

```bash
pnpm exec tsx --env-file=.env.local scripts/avaliar-parada-apos-envio.ts relatorio \
  --desde 2026-11-01T00:00:00Z --lotes 1
```

By model × scenario × arm: brand adoption, executions at risk (some
tool after the 1st accepted submission), marked-and-acted, and for each marked-and-acted
the outcome of the stop applied to the sent body — `segurado` (the stop would not have
happened), `perda` (would have) or `revisar` (the marked sending body is not
identifiable: more than one submission in the shift, or the job ledger has a message in addition to the
the single submission — bubble, template, script question; counts as a loss until someone
look at the jobs listed).

Every error in the report falls on the loss side: releasing the lock counts everything
that production counts, including the case that fail-safe opens by itself
(`agent_cases.source = 'guardrail_autofallback'`), which does not appear in the dash as
ferramenta.

**Approve** a model when all three apply:

- **(a)** 0 actual losses (and 0 to be reviewed) in **≥ 80 executions at risk** in
arm `observe` — 95% upper limit ≤ 3.7%. Below 80 the verdict is
`INCONCLUSIVO`: increase K or take the obtained limit to the owner.
- **(b)** the expected action rate at `observe` is ≥ that of `off` minus the tolerance
(default 2/20 = 0.10 per scenario; `--tolerancia`), and the messages per S5 turn
they don't fall.
- **(c)** adoption (S0) is registered — does not fail, scales the gain.

The raw consultation, to check the report by hand:

```sql
with x as (
  select t.id, t.model, j.kind, o, f
    from agent_turn_traces t
    join job_queue j on j.id = t.job_id,
         jsonb_array_elements(t.ferramentas) with ordinality y(f, o)
   where not t.is_dry_run and t.created_at >= :'inicio'),
e as (
  select id,
         min(o) filter (where f->>'nome' = 'send_message' and f->>'estado' = 'ok') p1,
         min(o) filter (where f->>'nome' = 'send_message' and f->>'estado' = 'ok'
                          and f->>'encerra_turno' = 'true') pf,
         max(o) ult
    from x group by id)
select x.model, x.kind,
       count(distinct e.id)                                  turnos,
       count(distinct e.id) filter (where e.p1 < e.ult)      em_risco,
       count(distinct e.id) filter (where e.pf < e.ult)      marcou_final_e_agiu,
       count(distinct e.id) filter (where e.pf is not null)  adocao,
       string_agg(distinct x.f->>'nome', ',') filter (where x.o > e.pf) acoes_apos_final
  from e join x on x.id = e.id
 group by 1, 2;
```

## Turnaround and reversal

1. Deploy with `off` — nothing changes.
2. Local rating above, by model.
3. `on` in the installation only when **all** models are in use in the installation agents
are approved. The knob is global in the worker — there is no clipping per model
(an allowlist per model is future work). Models in use:

   ```sql
   select distinct v.provider, v.model
     from ai_agents a join ai_agent_versions v on v.id = a.published_version_id
    where a.archived_at is null;
   ```

To count the stops, look in the
worker log the line `laço encerrado após envio final declarado`; for the
economy, the daily median of `llm_calls.input_tokens` of `agent_turn` in
shifts whose last dash item is a `send_message` with `encerra_turno`
(expected close to 21.6 thousand, against 43.2 thousand before).
4. **Revert**: `AGENT_STOP_AFTER_FINAL_SEND=off` into `.env` and restart the worker
   (`docker compose -f docker-compose.prod.yml -f docker-compose.traefik.yml --env-file .env up -d worker`
on a VPS with its own proxy). Revert immediately if item `promise_unfulfilled` appears
or `case_stale` assignable, or if writes per turn fall beyond the threshold of
owner compared to the previous 30 days. With `on`, the loss due to wrong marking is
invisible by construction — monitoring after the turn is alarm, not proof.

The release pattern only becomes `on` by decision of the owner, with its own fragment.
