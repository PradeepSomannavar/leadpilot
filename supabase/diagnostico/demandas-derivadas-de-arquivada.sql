-- =============================================================================
-- DIAGNÓSTICO SOMENTE-LEITURA — #2992
-- OPEN requests derived from ARCHIVED conversations in installations that
-- applied the backfill BEFORE #2825.
--
-- What this query does: reads. It does not write, close, delete or
-- invent outcomes. One row per candidate request, with a category that
-- distinguishes it from two things that are NOT residue — legitimate and ambiguous requests.
--
-- ── Why measurement comes before code ──────────────────────────────────
--
-- #2825 fixed the SOURCE (`where cv.status <> 'archived'` in R2 of the
-- "Índice de Atrito + DEMANDAS" appendix in baseline.sql): fresh installations no longer
-- create requests derived from archived conversations. Those that already applied the backfill
-- through migration 0136 or an earlier `update.sh` still have the rows, and
-- they reappear in every pending-item query. This query counts how many there
-- are, by installation and category. Their fate — close, delete,
-- leave — is a product decision: the `demandas_desfecho_coerente` constraint
-- requires an outcome alongside `fechada_em`, and choosing `resolvida`/`nao_procede`
-- for them would assert an outcome that never happened.
--
-- ── The population (what is counted) ──────────────────────────────────────
--
--   origem = 'derivada'            — the source R2 created. 'inbound'
--                                    (0138 trigger), 'handoff', 'followup' and
--                                    'manual' are excluded: they are human decisions
--                                    or native paths.
--   fechada_em is null            — the issue concerns OPEN requests. (Under the
--                                    constraint, desfecho is also null.)
--   no live conversation          — that is: all linked conversations
--                                    are `archived`, or there is no link
--                                    at all. A request with a live channel is EXCLUDED
--                                    by construction: it serves an ongoing
--                                    conversation and is not residue.
--
-- ── The three categories (in this order, first match wins) ───────────
--
--   legitima        Not residue. Something happened after the backfill:
--                   a human-written next step, human owner, linked
--                   deal, escalation case, advanced state, or no
--                   link (the query does not delete what it cannot
--                   explain). "Next step" counts only when it DIFFERS from the text
--                   the archive command itself writes — otherwise
--                   archiving would promote itself to a sign of work.
--   ambigua         Residue at its source, but with something pointing to it: two
--                   channels, a card (`conversations.current_demanda_id`), or
--                   a reference in `messages`/`lead_checkpoints`/`crm_tasks`
--                   (all `on delete set null` — deletion would clear the pointer of
--                   whoever is using it). Needs a decision, not a blanket rule.
--   derivada_limpa  One conversation, archived, and nothing else: the exact signature of the
--                   backfill. It is the only category a cleanup would consider —
--                   and this file does not perform one.
--
-- ── How to run ────────────────────────────────────────────────────────────
--
--   psql "$DATABASE_URL" -f supabase/diagnostico/demandas-derivadas-de-arquivada.sql
--
-- The repository script (scripts/demandas-derivadas-de-arquivada.ts) runs this in a
-- `read only` transaction and prints counts by category. Use a role that
-- sees all organizations (postgres or service_role): with RLS and a user
-- role, results are filtered by the caller's organization, and such a
-- "zero" is not a measurement.
--
-- For the number that puts "zero" in context (how many open derived requests exist in
-- total, including those with a live channel), run separately:
--
--   select count(*) from public.demandas
--    where origem = 'derivada' and fechada_em is null;
-- =============================================================================

with candidatas as (

  select d.id,
         d.organization_id,
         d.estado,
         d.aberta_em,
         d.agent_case_id,
         d.lead_id,
         d.dono_user_id,
         d.proximo_passo
    from public.demandas d
   where d.origem = 'derivada'
     and d.fechada_em is null
     -- No live linked conversation. Also matches "no link":
     -- `not exists` is true when the subquery finds no rows.
     and not exists (
       select 1
         from public.demanda_conversas dc
         join public.conversations cv on cv.id = dc.conversation_id
        where dc.demanda_id = d.id
          and cv.status <> 'archived'
     )
),

fatos as (

  select c.*,
         -- Links: how many and across how many channels. Requests span channels
         -- (ch. 5 §5.4), so two links can mean two channels or the same
         -- channel twice — both columns stay in the report.
         (select count(*)::int
            from public.demanda_conversas dc
           where dc.demanda_id = c.id) as conversas,
         (select count(distinct cv.channel_session_id)::int
            from public.demanda_conversas dc
            join public.conversations cv on cv.id = dc.conversation_id
           where dc.demanda_id = c.id) as canais,
         -- Does the conversation card point to this request?
         exists (select 1
                   from public.conversations cv
                  where cv.current_demanda_id = c.id) as no_card,
         -- References that `on delete set null` would clear.
         (select count(*)::int from public.messages m         where m.demanda_id = c.id) as mensagens,
         (select count(*)::int from public.lead_checkpoints k where k.demanda_id = c.id) as checkpoints,
         (select count(*)::int from public.crm_tasks t        where t.demanda_id = c.id) as tarefas
    from candidatas c
),

classificadas as (

  select f.*,
         case
           -- 1) Subsequent work, ordered from strongest to weakest.
           --    The quoted text is what `fn_service_status` writes automatically
           --    when archiving (baseline.sql, 0222 block): treating it as a human
           --    signal would make all archived residue look worked on.
           when f.proximo_passo is not null
                and btrim(f.proximo_passo) <> 'Revisar atendimento e registrar o desfecho da demanda'
             then 'legitima'
           when f.dono_user_id is not null then 'legitima'
           when f.lead_id is not null then 'legitima'
           when f.agent_case_id is not null then 'legitima'
           when f.estado <> 'aberta' then 'legitima'
           -- 2) No link at all: not residue, because residue has a
           --    signature. The query does not classify what it cannot explain.
           when f.conversas = 0 then 'legitima'
           -- 3) Something points to it. Needs a decision, not a blanket rule.
           when f.conversas > 1 or f.canais > 1 then 'ambigua'
           when f.no_card then 'ambigua'
           when f.mensagens > 0 or f.checkpoints > 0 or f.tarefas > 0 then 'ambigua'
           -- 4) The rest: one archived conversation and nothing else.
           else 'derivada_limpa'
         end as categoria
    from fatos f
),

com_motivo as (

  -- The `when` order here MIRRORS `classificadas`: the reason explains
  -- the category, and a mismatch between category and reason makes the report lie
  -- without any counts changing.
  select c.*,
         case c.categoria
           when 'legitima' then
             case
               when c.proximo_passo is not null
                    and btrim(c.proximo_passo) <> 'Revisar atendimento e registrar o desfecho da demanda'
                 then 'proximo_passo_de_gente'
               when c.dono_user_id is not null then 'dono_humano'
               when c.lead_id is not null then 'ligada_a_negocio'
               when c.agent_case_id is not null then 'nasceu_de_caso'
               when c.estado <> 'aberta' then 'estado_avancado'
               else 'sem_vinculo'
             end
           when 'ambigua' then
             case
               when c.conversas > 1 or c.canais > 1 then 'compartilhada_entre_canais'
               when c.no_card then 'card_aponta_para_ela'
               when c.mensagens > 0 then 'referenciada_por_mensagem'
               when c.checkpoints > 0 then 'referenciada_por_checkpoint'
               else 'referenciada_por_tarefa'
             end
           else 'conversa_arquivada_sem_mais_nada'
         end as motivo
    from classificadas c
)

select categoria,
       motivo,
       organization_id,
       id as demanda_id,
       aberta_em,
       estado,
       conversas,
       canais,
       no_card,
       mensagens,
       checkpoints,
       tarefas
  from com_motivo
 order by categoria, organization_id, aberta_em, demanda_id;
