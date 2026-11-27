# Diagnosis — signals that point to the cause, without reading conversations

Access and limits: follow `deskcomm-metricas` (`SUPABASE_DB_URL` from inside the VPS or a read-only
role created by the user; always filter by `organization_id`; use aggregates). Use `:org`,
`:agente`, `:de`, and `:ate` as parameters. First find the published version and date:

```sql
select a.name, a.published_version_id, v.version_number, v.provider, v.model, v.created_at as publicada_em,
       length(v.system_prompt) as tamanho_do_prompt, cardinality(v.pipeline_ids) as funis,
       cardinality(v.knowledge_source_ids) as materiais, cardinality(v.tool_ids) as capacidades,
       v.trigger_config->'filters'->'business_hours' as horario
  from public.ai_agents a join public.ai_agent_versions v on v.id = a.published_version_id
 where a.organization_id = :org and a.id = :agente;
```

## 1. Guardrail vetoes — the most common source of "strange replies"

```sql
select t.vetoed_gate, t.vetoed_code, count(*) as vetos, count(distinct t.job_id) as turnos
  from public.before_send_traces t
  join public.llm_calls c on c.job_id = t.job_id and c.organization_id = t.organization_id
 where t.organization_id = :org and c.agent_id = :agente and t.vetoed_gate is not null
   and t.created_at >= :de and t.created_at < :ate
 group by 1,2 order by 3 desc;
```
`internal_vocabulary` → the prompt (or memory) teaches jargon. `promise`/`semantic_promise` → the
prompt permits something the table does not. `case_promise` → promises a person without opening a
case. `agenda_stall` → discusses scheduling without using the calendar (often "encaminhe ao
gerente"). `disclosure` → removed the introduction. Older calls may have a null `agent_id`; if the
filter returns no rows, remove `c.agent_id` and inspect the whole organization, stating that scope.

## 2. Too many (or too few) handoffs to a person

```sql
select count(*) filter (where kind='handoff') as handoffs,
       count(*) filter (where kind='budget_exceeded') as teto_estourado,
       count(*) filter (where kind='capabilities_missing') as capacidade_faltando
  from public.agent_inbox_items
 where organization_id = :org and created_at >= :de and created_at < :ate;

select status, source, count(*) as casos, percentile_cont(0.5) within group (order by followup_attempts) as retornos_p50
  from public.agent_cases where organization_id = :org and agent_id = :agente
   and opened_at >= :de and opened_at < :ate group by 1,2;
```
Many handoffs but few cases: the prompt says to "call someone" too early. Few handoffs and many
vetoes: the agent keeps trying when it should hand off.

## 3. Does the knowledge base answer?

```sql
select count(*) as consultas, count(*) filter (where hits > 0) as com_acerto,
       count(*) filter (where hits = 0 and top_score >= threshold - 0.1) as quase_no_limiar,
       count(*) filter (where hits = 0 and top_score <  threshold - 0.1) as material_nao_cobre,
       round(avg(threshold)::numeric,2) as limiar
  from public.knowledge_searches
 where organization_id = :org and agent_id = :agente and created_at >= :de and created_at < :ate;
```
No queries despite linked materials: the prompt does not tell the agent to consult them (or says it
should "already know"). Near the threshold: adjust the technical threshold, not the prompt.
Material does not cover the topic: update the knowledge base, not the prompt.

## 4. Is the router sending the conversation to the right agent?

```sql
select intent_name, outcome, count(*) from public.ai_router_decisions
 where organization_id = :org and created_at >= :de and created_at < :ate group by 1,2 order by 3 desc;
```
High `no_match`/`classifier_failed`: intents are poorly described or lack examples; this is a
router issue.

## 5. Turn cost and size

```sql
select purpose, count(*) as chamadas, round(avg(input_tokens)) as tokens_in_medio,
       round(avg(output_tokens)) as tokens_out_medio, round(avg(cache_read_tokens)) as cache_medio,
       sum(cost_cents) as custo_cents, count(*) filter (where cost_cents is null) as sem_preco,
       percentile_cont(0.5) within group (order by latency_ms) as p50_ms
  from public.llm_calls where organization_id = :org and agent_id = :agente
   and created_at >= :de and created_at < :ate group by 1 order by custo_cents desc nulls last;
```
High `tokens_in_medio` with low cache use: the system is not stable between turns (the prompt or
memory is changing), or the prompt is simply too large. Remove what the engine already handles.

## 6. Outside business hours

```sql
select extract(hour from (m.sent_at at time zone o.timezone))::int as hora, count(*) as recebidas
  from public.messages m join public.organizations o on o.id = m.organization_id
 where m.organization_id = :org and m.direction='inbound' and m.sent_at >= :de and m.sent_at < :ate
 group by 1 order by 1;
```
Compare against the version's `business_hours`: messages outside the window are delayed. A customer
who writes at 10 p.m. gets a reply in the morning; that is not a prompt issue.

## 7. If inspecting conversations is essential

Only with the user's knowledge, only on the installation, and only the minimum relevant excerpt:
the N most recent conversations with a veto or handoff. Read `direction`, `sent_via`, `sent_at`,
and the body **only** of agent messages (`sent_via = 'ai'`), not customer messages, to see **how**
the agent speaks, not whom it is speaking about. Never copy content outside the session.

```sql
select m.conversation_id, m.sent_at, m.body
  from public.messages m
 where m.organization_id = :org and m.direction = 'outbound' and m.sent_via = 'ai'
   and m.conversation_id in (
     select c.id from public.conversations c where c.organization_id = :org
        and c.last_handoff_at >= :de order by c.last_handoff_at desc limit 5)
 order by m.conversation_id, m.sent_at;
```

## Before/after (the table for the report)

| Test message | Published version: text / actions / guardrails | New version: text / actions / guardrails | Improved? |
|---|---|---|---|

After publication, review vetoes, handoffs, successful knowledge-base queries, cost per turn, and
conversion after 7–14 days—compared **by publication date** using `deskcomm-metricas`.
