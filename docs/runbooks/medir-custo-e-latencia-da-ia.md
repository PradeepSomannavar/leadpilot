# Runbook — how much AI costs and how long it takes

For those who operate a VPS and want **numbers**, not impressions: how much each part of the AI
spent, how many services she provided, and how long the customer waits between sending the
message and receive the first response — with deliberate waiting separated from
real slowness.

Everything here is **read only**. Run **on the VPS, from within the installation folder**, and
the `psql` is that of the container: the VPS installed by the kit does not bring a client from Postgres
on the host, and the connection string lives in `.env`, not in your shell. Why each
line is at [`rodar-sql-na-vps.md`](./rodar-sql-na-vps.md).

```bash
P="$(find /root /opt /home /var/www -maxdepth 4 -name docker-compose.prod.yml 2>/dev/null | head -1)"
if [ -n "$P" ]; then cd "$(dirname "$P")" && pwd; else echo "instalação não encontrada"; fi
bash -c 'source hostgator-setup-kit/_common.sh && load_env .env && pg_container -it postgres:17-alpine psql "$(url_do_schema)"'   # sessão interativa
```

and, within it, choose the organization once (the id is in
`select id, name from organizations;`):

```sql
\set org '00000000-0000-0000-0000-000000000000'
```

All queries below filter by `:'org'`. Cash amounts come out of
`llm_calls.cost_cents`, which is **cent of a dollar** calculated by the
code prices (`lib/agent-engine/edge/llm/pricing.ts`). `cost_cents` empty
means **price unknown** — not "free". That's why consultations count
the unpriced lines separately, instead of adding them as zero.

---

## 1. Cost and tokens per AI point (last 7 days)

Each line of `llm_calls` is a call to a model, and `purpose` tells which point
made the call (same name as the **AI Agent → Executions** screen).

```sql
select purpose,
       count(*)                                            as chamadas,
       count(*) filter (where status = 'erro')             as com_erro,
       sum(input_tokens)                                   as tokens_entrada,
       sum(output_tokens)                                  as tokens_saida,
       sum(cache_read_tokens)                              as lidos_do_cache,
       sum(cache_write_tokens)                             as gravados_no_cache,
       round(100.0 * sum(cache_read_tokens) / nullif(sum(input_tokens), 0), 1)
                                                           as taxa_de_cache_pct,
       round(sum(cost_cents) / 100.0, 4)                   as custo_usd,
       count(*) filter (where cost_cents is null and status = 'ok')
                                                           as chamadas_sem_preco
  from llm_calls
 where organization_id = :'org'
   and created_at >= now() - interval '7 days'
 group by purpose
 order by sum(cost_cents) desc nulls last;
```

How to read:

- **`taxa_de_cache_pct`** is the fraction of the entry that came from the provider cache
(`input_tokens` already includes the tokens read from the cache). Cache read costs one
fraction of normal input; a point with a lot of entry and a rate close to zero is
research candidate.
- **`chamadas_sem_preco`** greater than zero means that `custo_usd` is
**below** the real. It happens with a model that the price list does not recognize, and
always with the audio transcription made by the transcription service (below). The error line is left out: it
It also has an empty cost, but the provider refused and did not charge a token.
- **`visao_de_imagem`** and **`transcricao_de_audio`** are the worker calls
media (description of photo, audio and video frames). They only appear
from the version that brought this runbook — before, this expense did not allow
no line. The transcription depends on who heard the audio, recorded in
`origem_da_escolha`: with `modelo_da_organizacao` was the conversation model,
charged per token — the line has tokens and cost and **counts towards the cap**, like the
vision. With `servico_da_instalacao` or `padrao_openai_compativel` was the service
transcription, which has its own price, unknown to the system, and does not return
  tokens: the line has the count and latency, with the empty cost — and therefore
**does not count towards the budget ceiling**.
Provider failed media call also writes line, with
`status = 'erro'`.

## 2. Services per day and average cost of each

A **shift** is an agent job: the customer wrote, the agent read and responded
(or decided not to respond). Every shift has an `agent_turn` call, and the
auxiliary calls from the same turn (classifiers, checkpoint) carry the
even `job_id`.

```sql
with turnos as (
  select distinct job_id
    from llm_calls
   where organization_id = :'org'
     and purpose = 'agent_turn'
     and job_id is not null
     and created_at >= now() - interval '7 days'
)
select date_trunc('day', c.created_at)::date                     as dia,
       count(distinct c.job_id)                                  as turnos,
       count(*)                                                  as chamadas,
       round(count(*)::numeric / nullif(count(distinct c.job_id), 0), 1)
                                                                 as chamadas_por_turno,
       round(sum(c.cost_cents) / 100.0, 4)                       as custo_usd,
       round(sum(c.cost_cents) / 100.0 / nullif(count(distinct c.job_id), 0), 5)
                                                                 as custo_medio_por_turno_usd,
       count(*) filter (where c.cost_cents is null)              as chamadas_sem_preco
  from llm_calls c
  join turnos t on t.job_id = c.job_id
 where c.organization_id = :'org'
   and c.created_at >= now() - interval '8 days'
 group by 1
 order by 1;
```

And which point weighs within the turn:

```sql
with turnos as (
  select distinct job_id from llm_calls
   where organization_id = :'org' and purpose = 'agent_turn'
     and job_id is not null and created_at >= now() - interval '7 days'
)
select c.purpose,
       count(*)                                                       as chamadas,
       round(100.0 * sum(c.cost_cents) / nullif(sum(sum(c.cost_cents)) over (), 0), 1)
                                                                      as pct_do_custo_dos_turnos
  from llm_calls c
  join turnos t on t.job_id = c.job_id
 where c.organization_id = :'org'
 group by c.purpose
 order by 3 desc nulls last;
```

The media (`visao_de_imagem`, `transcricao_de_audio`) does not have `job_id` — wheel
before the shift, in its own worker — and therefore stays out of these two queries.
Its cost is in the consultation in section 1.

## 3. How long does the customer wait for the first response from AI

The rule: from the **first** message from the customer that remained unanswered until the
**first** message that the AI registered for sending (`sent_via = 'ai'`) on
same conversation. Burst of messages counts from the first. They stay out
conversations where a person responded before the AI.

```sql
with m as (
  select id, conversation_id, direction, created_at,
         lag(direction) over (partition by conversation_id order by created_at) as anterior
    from messages
   where organization_id = :'org'
     and created_at >= now() - interval '7 days'
),
inicio_da_espera as (
  select id, conversation_id, created_at
    from m
   where direction = 'inbound' and anterior is distinct from 'inbound'
),
primeira_saida as (
  select i.id, i.created_at as cliente_escreveu,
         s.created_at as saiu_em, s.sent_via
    from inicio_da_espera i
    cross join lateral (
      select o.created_at, o.sent_via
        from messages o
       where o.organization_id = :'org'
         and o.conversation_id = i.conversation_id
         and o.direction = 'outbound'
         and o.status <> 'failed'
         and o.created_at > i.created_at
       order by o.created_at
       limit 1
    ) s
)
select count(*)                                                     as respostas,
       round(percentile_cont(0.5) within group (order by extract(epoch from saiu_em - cliente_escreveu))::numeric, 1)
                                                                    as p50_segundos,
       round(percentile_cont(0.95) within group (order by extract(epoch from saiu_em - cliente_escreveu))::numeric, 1)
                                                                    as p95_segundos
  from primeira_saida
 where sent_via = 'ai';
```

**This number is NOT "slowness".** It purposely adds two waits that the
product does to protect your number and not respond halfway:

- a **coalescing window** (debounce): the agent waits for the client to finish
to write before responding (`INBOUND_DEBOUNCE_MS`, with a ceiling);
- the **human delay** before the first bubble, which mimics typing time.

It also carries the deferral: message that arrived outside the sending window
or the agent's time is only answered when the window opens, and these times
come in here. Section 4 leaves them out.

Reducing either cooldown is an anti-ban decision, not a bug fix.
performance. To know how much of each installment is deliberate waiting and how much is
work, use section 4.

## 4. The stages, separated

Each step below has its own written rule. Read them side by side, never added together.

```sql
with despacho as (
  select e.id as evento_id,
         (e.payload->>'inbound_message_id')::uuid as mensagem_id,
         e.created_at as despachado_em
    from event_log e
   where e.organization_id = :'org'
     and e.event_type = 'ai_agent.dispatch_requested'
     and e.created_at >= now() - interval '7 days'
),
etapas as (
  select extract(epoch from d.despachado_em - msg.created_at) * 1000  as webhook_ms,
         extract(epoch from j.created_at - d.despachado_em) * 1000    as espera_do_dreno_ms,
         extract(epoch from j.run_after - j.created_at) * 1000        as debounce_ms,
         w.value - extract(epoch from j.run_after - j.created_at) * 1000 as fila_ms,
         t.value                                                      as turno_ms
    from despacho d
    join messages msg on msg.id = d.mensagem_id and msg.organization_id = :'org'
    join job_queue j  on j.source_event_id = d.evento_id and j.organization_id = :'org'
    left join metrics w on w.organization_id = :'org' and w.name = 'run_queue_wait_ms'
                       and w.created_at >= now() - interval '8 days'
                       and w.labels->>'job_id' = j.id::text
    left join metrics t on t.organization_id = :'org' and t.name = 'run_wall_ms'
                       and t.created_at >= now() - interval '8 days'
                       and t.labels->>'job_id' = j.id::text
   -- só job que nunca voltou para a fila: o retry soma tentativa (attempts > 1);
   -- o adiamento (janela anti-ban, horário do agente, teto de envio, espera de
   -- saldo, agenda, envio que a sessão pôs em espera) devolve a tentativa e
   -- reescreve run_after, mas grava last_error, que ninguém limpa depois. O hold de sessão NÃO é excluído
   -- aqui: ao liberar, o watchdog devolve o run_after original e apaga a marca.
   where j.attempts = 1
     and j.last_error is null
     and not (j.payload ? 'held_run_after')
)
select 'webhook (mensagem → despacho)'       as etapa, count(webhook_ms) as n,
       round(percentile_cont(0.5)  within group (order by webhook_ms)::numeric) as p50_ms,
       round(percentile_cont(0.95) within group (order by webhook_ms)::numeric) as p95_ms from etapas
union all
select 'espera do dreno (despacho → job)', count(espera_do_dreno_ms),
       round(percentile_cont(0.5)  within group (order by espera_do_dreno_ms)::numeric),
       round(percentile_cont(0.95) within group (order by espera_do_dreno_ms)::numeric) from etapas
union all
select 'debounce — espera DELIBERADA',       count(debounce_ms),
       round(percentile_cont(0.5)  within group (order by debounce_ms)::numeric),
       round(percentile_cont(0.95) within group (order by debounce_ms)::numeric) from etapas
union all
select 'fila (vencido → worker pegou)',      count(fila_ms),
       round(percentile_cont(0.5)  within group (order by fila_ms)::numeric),
       round(percentile_cont(0.95) within group (order by fila_ms)::numeric) from etapas
union all
select 'turno (worker pegou → terminou)',    count(turno_ms),
       round(percentile_cont(0.5)  within group (order by turno_ms)::numeric),
       round(percentile_cont(0.95) within group (order by turno_ms)::numeric) from etapas;
```

What each stage measures, and what it does not measure:

| stage | ruler | observation |
|---|---|---|
| webhook | `event_log.created_at` of dispatch − `messages.created_at` of message | synchronous receipt work |
| drain wait | `job_queue.created_at` − dispatch | how long the dispatch waited for the worker to read it. **In audio, photo or video messages, the wait for transcription or description is included** (ceiling of around 120 s): the job is only created when the most recent media has finished being read |
| **debounce** | `job_queue.run_after` − `job_queue.created_at` | **deliberate wait**: the customer may still be typing |
| queue | `run_queue_wait_ms` − debounce | the job could already run and there was no vacancy, or another shift from the same contact was running — **or WhatsApp's session was out** (see below) |
| shift | `run_wall_ms` | from the worker to take the job until it closes: readings, model calls, sending bubbles **and human delay** |

Honest limits of this measurement:

- Only the **first message of each burst** creates a job. The following come from
ride on the job already scheduled and do not appear in this appointment.
- The **human delay** is not recorded in the database; he is inside
`turno`. The value of each shift appears in the worker log:

  ```bash
  docker compose -f docker-compose.prod.yml logs worker \
    | grep 'atraso humano antes da 1ª bolha' | tail -20
  ```

(`atraso_ms` is what the agent waited on purpose that turn; when the
model has already taken longer than the target, it is zero.)
- The time the job was **held because the WhatsApp session was
outside** appears inside `fila`. When releasing the job, the session watchdog
returns the original time and erases the mark you held, then no
There is a way to separate the two waits. A `fila` of minutes or hours in a day
that WhatsApp fell is the session, not a lack of vacancy in the worker.
- Shift postponed (outside the submission window, outside agent hours, ceiling
shipping, waiting for balance) is **outside** of the consultation: his time is an agenda, not
  demora.
- `job_queue.locked_at` does not serve as a time stamp: it returns to empty when
the job ends. That's why `run_queue_wait_ms` and `run_wall_ms` exist.

## 5. Job time metrics, direct

`run_queue_wait_ms` and `run_wall_ms` are written to table `metrics` at the end of
every agent job that ends successfully — including the one that did not call a model
none. The job that failed and the transactional deliveries (reminder and
approved answer), which close in another way. Labels only take ids (`job_id`, `contact_id`, `kind`).

```sql
select name,
       labels->>'kind'                                                     as tipo_de_job,
       count(*)                                                            as jobs,
       round(percentile_cont(0.5)  within group (order by value)::numeric) as p50_ms,
       round(percentile_cont(0.95) within group (order by value)::numeric) as p95_ms,
       round(max(value)::numeric)                                          as max_ms
  from metrics
 where organization_id = :'org'
   and name in ('run_queue_wait_ms', 'run_wall_ms')
   and created_at >= now() - interval '7 days'
 group by 1, 2
 order by 1, 2;
```

- `run_queue_wait_ms` = from the job created until the worker picks it up. **Includes
debounce** and any postponement (waiting for balance, retrying after
error, job created with a time scheduled for later). An hourly rate here can
be the agenda, not delay. To isolate the queue, use section 4.
- `run_wall_ms` = the worker picks up the job until it closes, counted on the worker's clock
bench at both ends.

Both only exist for jobs that ran after the version that brought this
runbook.
