import { currentExecutionBoundary, guardServiceEffect } from "@/lib/customer-service/fronteira-server";
import { CASE_TYPES, type CaseType } from "@/lib/ai/case-copy";

import { z } from 'zod';
import type pg from 'pg';

import type { Queryable } from '../queue/queue';

export interface CaseIds {
  tenantId: string;
  conversationId: string;
  agentId?: string | null;
}


export type CaseEventKind =
  | 'opened'
  | 'human_replied'
  | 'lead_asked'
  | 'lead_provided'
  | 'lead_unresponsive'
  | 'resolved'
  | 'escalated'
  | 'cancelled'
  | 'agent_noted'
  // (migration 0292) A equipe foi avisada no WhatsApp de que este caso abriu.
  // Escrito pelo handler do aviso DEPOIS do envio, com `actor_kind='system'`.
  | 'alert_sent';


const TYPES_OF_CASE_KEYS = Object.keys(CASE_TYPES) as [CaseType, ...CaseType[]];

/** Whitelist EXATA do payload de open_human_case — mesmo padrão .strict() da F2-10/F3-02. */
export const openHumanCaseInputSchema = z.strictObject({
  title: z.string().min(1).max(200),
  summary: z.string().min(1).max(4_000),
  blocker: z.string().min(1).max(1_000),

  kind: z.enum(TYPES_OF_CASE_KEYS).optional(),
});
export type OpenHumanCaseInput = z.infer<typeof openHumanCaseInputSchema>;

/** Whitelist EXATA do payload de provide_case_update. */
export const provideCaseUpdateInputSchema = z.strictObject({
  case_id: z.string().uuid(),
  info: z.string().min(1).max(4_000),
});
export type ProvideCaseUpdateInput = z.infer<typeof provideCaseUpdateInputSchema>;

const OPEN_STATUSES = ['awaiting_human', 'awaiting_lead'] as const;


export async function hasOpenCaseForContact(
  db: Queryable,
  tenantId: string,
  conversationId: string,
): Promise<boolean> {
  const { rows } = await db.query<{ open: boolean }>(
    `select exists (
       select 1 from agent_cases
        where organization_id = $1 and conversation_id = $2
          and status = any($3::text[])
     ) as open`,
    [tenantId, conversationId, OPEN_STATUSES],
  );
  return rows[0]?.open === true;
}

export interface CaseAwaitingLead {
  id: string;
  eventId: string;
  title: string;

  ask: string | null;
}


export function caseAwaitingCustomerBlock(caseValue: CaseAwaitingLead | null): string {
  if (caseValue === null) return '';
  if (caseValue.ask === null) {
    return (
      `## Open case from a previous conversation with this customer
There's an open case (case_id: ${caseValue.id}), about "${caseValue.title}", that was waiting for information from them in a previous conversation. That request doesn't apply to the current conversation: don't resume or chase anything about that case. Only if their message brings information about that subject on its own, call provide_case_update with this case_id and the information received — DON'T say you already passed it on/told the person responsible without calling the tool.`
    );
  }
  return (
    `## Case waiting for a reply from this customer
There's an open case (case_id: ${caseValue.id}) waiting for information from them: "${caseValue.ask}". If their message answers it, call provide_case_update with this case_id and the information received — DON'T say you already passed it on/told the person responsible without calling the tool.`
  );
}


export async function getCaseAwaitingLead(
  db: Queryable,
  tenantId: string,
  conversationId: string,
): Promise<CaseAwaitingLead | null> {
  const { rows } = await db.query<CaseAwaitingLead>(
    `select c.id, e.id as "eventId", c.title,
            case when public.fn_case_at_current_boundary(c.organization_id, c.id) then e.body end as ask
       from agent_cases c
       join lateral (
         select id, body from agent_case_events
          where organization_id = c.organization_id and case_id = c.id and kind = 'human_replied' and human_action = 'need_lead_info'
          order by created_at desc, id desc
          limit 1
       ) e on true
      where c.organization_id = $1 and c.conversation_id = $2 and c.status = 'awaiting_lead'
      limit 1`,
    [tenantId, conversationId],
  );
  return rows[0] ?? null;
}

export type OpenCaseResult =
  | { ok: true; caseId: string }
  | { ok: false; error: { code: string; message: string } };


export const OPEN_CASE_REQUEST_CUSTOMER_REPLY =
  'I noted your request here in our conversation; for now I can\'t give you a time frame.';


export function openCaseRejection(): OpenCaseResult {
  return {
    ok: false,
    error: {
      code: 'case_already_open',
      message:
        `there's already an open human case for this conversation: the team was NOT notified of this new request, and nothing new went out to anyone now. DON'T tell the customer the team was called, notified or that the request was forwarded, and don't promise a time frame or that someone will reply because of it. If you have the crm_add_case_note tool, record the new request in the open case (the note goes into the timeline that whoever continues the case will read). DON'T use provide_case_update for this: it's only for the information the case asked the customer for. Only tell the customer the request was recorded in the case if you actually recorded it. Reply to the customer only in this spirit: "${OPEN_CASE_REQUEST_CUSTOMER_REPLY}" Wait for the agent's reply before opening another case.`,
    },
  };
}


const CASE_KIND_DB: Record<string, string> = {
  acesso: 'access',
  agendamento: 'scheduling',
  duvida: 'question',
  financeiro: 'finance',
  outro: 'other',
  problema: 'problem',
};

export async function openCase(
  db: pg.Pool,
  ids: CaseIds,
  input: {
    title: string;
    summary: string;
    blocker: string;
    contextSnapshot?: Record<string, unknown>;
    source?: 'agent' | 'guardrail_autofallback';
    kind?: string;
  },
): Promise<OpenCaseResult> {
  await guardServiceEffect();
  const source = input.source ?? 'agent';
  const actorKind = source === 'agent' ? 'agent' : 'system';

  const { rows } = await db.query<{ case_id: string }>(
    `with new_case as (
       insert into agent_cases
         (organization_id, conversation_id, agent_id, title, summary, blocker, context_snapshot, source, kind)
       select $1, $2, $3, $4, $5, $6, $7::jsonb, $8, $11
        where not exists (
          select 1 from agent_cases
           where organization_id = $1 and conversation_id = $2
             and status = any($9::text[])
        )
       returning id
     )
     insert into agent_case_events (organization_id, case_id, kind, actor_kind)
     select $1, id, 'opened', $10
       from new_case
     returning case_id`,
    [
      ids.tenantId,
      ids.conversationId,
      ids.agentId ?? null,
      input.title,
      input.summary,
      input.blocker,
      JSON.stringify({ ...(input.contextSnapshot ?? {}), ...(currentExecutionBoundary() ? { service_boundary: currentExecutionBoundary() } : {}) }),
      source,
      OPEN_STATUSES,
      actorKind,


      CASE_KIND_DB[input.kind ?? 'outro'] ?? input.kind ?? 'other',
    ],
  );

  const caseId = rows[0]?.case_id;
  if (caseId === undefined) {


    return openCaseRejection();
  }
  return { ok: true, caseId };
}

export type ProvideCaseUpdateResult =
  | { ok: true; foraDaFronteira: boolean }
  | { ok: false; error: { code: string; message: string } };


export async function provideCaseUpdate(
  db: pg.Pool,
  ids: CaseIds,
  input: { caseId: string; info: string; requestEventId?: string; clientMessageId?: string; sourceJobId?: string },
): Promise<ProvideCaseUpdateResult> {
  await guardServiceEffect();

  const { rows } = await db.query<{ case_id: string; fora_da_fronteira: boolean }>(
    `with request as (
       select id from agent_case_events
        where organization_id = $1 and case_id = $2
          and kind = 'human_replied' and human_action = 'need_lead_info'
        order by created_at desc, id desc limit 1
     ), updated as (
       update agent_cases ac
          set status = 'awaiting_human', updated_at = now()
        where organization_id = $1 and id = $2 and status = 'awaiting_lead'
          and conversation_id = $4
          and exists (select 1 from request where $5::uuid is null or id = $5)
          and ($6::uuid is null or exists (
            select 1 from messages m join conversations c on c.organization_id=m.organization_id and c.id=m.conversation_id
            where m.organization_id=$1 and m.conversation_id=$4 and m.id=$6 and m.direction='inbound'
              and m.contact_id=c.contact_id and m.service_revision=c.service_revision
              and ($7::uuid is null or exists(select 1 from job_queue j where j.organization_id=$1
                and j.contact_id=c.contact_id and j.id=$7 and j.kind='inbound_turn'
                and j.payload->>'inbound_message_id'=m.id::text))))
        returning id
     ), provided as (
       insert into agent_case_events (organization_id, case_id, kind, actor_kind, body, metadata)
       select $1, id, 'lead_provided', 'lead', $3,
              jsonb_build_object('request_event_id', (select id from request), 'client_message_id', $6::uuid, 'source_job_id', $7::uuid,
                'fora_da_fronteira', not public.fn_case_at_current_boundary($1, id))
         from updated returning id, case_id, (metadata->>'fora_da_fronteira')::boolean as fora_da_fronteira
     ), queued as (
       insert into event_log (organization_id, event_type, entity_kind, entity_id, payload)
       select $1, 'ai.case_updated', 'agent_case', p.case_id,
              jsonb_build_object('case_id', p.case_id, 'case_event_id', p.id,
                'conversation_id', c.id, 'contact_id', c.contact_id,
                'config_revision', cfg.updated_at::text)
         from provided p
         join conversations c on c.organization_id = $1 and c.id = $4
         left join case_notice_settings cfg on cfg.organization_id = $1
       returning entity_id as case_id
     ) select q.case_id, p.fora_da_fronteira from queued q join provided p on p.case_id = q.case_id`,
    [ids.tenantId, input.caseId, input.info, ids.conversationId, input.requestEventId ?? null, input.clientMessageId ?? null, input.sourceJobId ?? null],
  );

  const recorded = rows[0];
  if (recorded === undefined) {
    return {
      ok: false,
      error: {
        code: 'invalid_case_state',
        message: 'the case isn\'t waiting for information from the lead (awaiting_lead); nothing was changed.',
      },
    };
  }
  return { ok: true, foraDaFronteira: recorded.fora_da_fronteira };
}


function transitioned(rowCount: number | null): boolean {
  return (rowCount ?? 0) > 0;
}


export async function resolveCaseFromHuman(
  db: Queryable,
  tenantId: string,
  caseId: string,
  actorUserId: string,
  note: string,
): Promise<boolean> {
  const { rowCount } = await db.query(
    `with updated as (
       update agent_cases
          set status = 'resolved', closed_at = now(), updated_at = now()
        where organization_id = $1 and id = $2 and status = 'awaiting_human'
        returning id
     )
     insert into agent_case_events (organization_id, case_id, kind, actor_kind, actor_user_id, human_action, body)
     select $1::uuid, id, 'human_replied', 'human', $3::uuid, 'resolved', $4::text from updated
     union all
     select $1::uuid, id, 'resolved', 'human', $3::uuid, null::text, null::text from updated`,
    [tenantId, caseId, actorUserId, note],
  );
  return transitioned(rowCount);
}


export async function markAwaitingLead(
  db: Queryable,
  tenantId: string,
  caseId: string,
  actorUserId: string,
  ask: string,
): Promise<boolean> {
  const { rowCount } = await db.query(
    `with updated as (
       update agent_cases
          set status = 'awaiting_lead', updated_at = now()
        where organization_id = $1 and id = $2 and status = 'awaiting_human'
        returning id
     )
     insert into agent_case_events (organization_id, case_id, kind, actor_kind, actor_user_id, human_action, body)
     select $1::uuid, id, 'human_replied', 'human', $3::uuid, 'need_lead_info', $4::text from updated
     union all
     select $1::uuid, id, 'lead_asked', 'human', $3::uuid, null::text, null::text from updated`,
    [tenantId, caseId, actorUserId, ask],
  );
  return transitioned(rowCount);
}


export async function escalateCase(
  db: Queryable,
  tenantId: string,
  caseId: string,
  actorUserId: string,
  reason: string,
): Promise<boolean> {
  const { rowCount } = await db.query(
    `with updated as (
       update agent_cases
          set status = 'escalated', closed_at = now(), updated_at = now()
        where organization_id = $1 and id = $2 and status = 'awaiting_human'
        returning id
     )
     insert into agent_case_events (organization_id, case_id, kind, actor_kind, actor_user_id, human_action, body)
     select $1::uuid, id, 'human_replied', 'human', $3::uuid, 'escalate', $4::text from updated
     union all
     select $1::uuid, id, 'escalated', 'human', $3::uuid, null::text, null::text from updated`,
    [tenantId, caseId, actorUserId, reason],
  );
  return transitioned(rowCount);
}


export async function recordAgentNote(
  db: Queryable,
  tenantId: string,
  caseId: string,
  body: string,
): Promise<boolean> {
  const { rowCount } = await db.query(
    `insert into agent_case_events (organization_id, case_id, kind, actor_kind, body)
     select $1::uuid, c.id, 'agent_noted', 'agent', $3::text
       from agent_cases c
      where c.organization_id = $1 and c.id = $2 and c.status = any($4::text[])`,
    [tenantId, caseId, body, OPEN_STATUSES],
  );
  return transitioned(rowCount);
}


export type TicketOutcome = 'resolvido' | 'sem_necessidade';

const STATUS_OF_OUTCOME: Record<TicketOutcome, string> = {
  resolvido: 'resolved',
  sem_necessidade: 'cancelled',
};

const EVENT_OF_OUTCOME: Record<TicketOutcome, CaseEventKind> = {
  resolvido: 'resolved',
  sem_necessidade: 'cancelled',
};


export async function closeTicketAsAgent(
  db: Queryable,
  tenantId: string,
  caseId: string,
  input: { desfecho: TicketOutcome; nota: string },
): Promise<boolean> {
  return closeTicketWithAuthor(db, tenantId, caseId, {
    ...input,
    autor: { kind: 'agent' },
  });
}


type AutorDoEncerramento = { kind: 'agent' } | { kind: 'human'; userId: string };


async function closeTicketWithAuthor(
  db: Queryable,
  tenantId: string,
  caseId: string,
  input: { desfecho: TicketOutcome; nota: string; autor: AutorDoEncerramento },
): Promise<boolean> {
  if (input.autor.kind === 'agent') {
    const { rowCount } = await db.query(
      `with updated as (
         update agent_cases
            set status = $3, closed_at = now(), updated_at = now()
          where organization_id = $1 and id = $2 and status = any($6::text[])
          returning id
       )
       insert into agent_case_events (organization_id, case_id, kind, actor_kind, body)
       select $1::uuid, id, 'agent_noted', 'agent', $5::text from updated
       union all
       select $1::uuid, id, $4::text, 'agent', null::text from updated`,
      [
        tenantId,
        caseId,
        STATUS_OF_OUTCOME[input.desfecho],
        EVENT_OF_OUTCOME[input.desfecho],
        input.nota,
        OPEN_STATUSES,
      ],
    );
    return transitioned(rowCount);
  }

  const { rowCount } = await db.query(
    `with updated as (
       update agent_cases
          set status = $3, closed_at = now(), updated_at = now()
        where organization_id = $1 and id = $2 and status = any($6::text[])
        returning id
     )
     insert into agent_case_events (organization_id, case_id, kind, actor_kind, actor_user_id, body)
     select $1::uuid, id, $4::text, 'human', $7::uuid, $5::text from updated`,
    [
      tenantId,
      caseId,
      STATUS_OF_OUTCOME[input.desfecho],
      EVENT_OF_OUTCOME[input.desfecho],
      input.nota,
      OPEN_STATUSES,
      input.autor.userId,
    ],
  );
  return transitioned(rowCount);
}


export async function closeTicketAsHuman(
  db: Queryable,
  tenantId: string,
  caseId: string,
  actorUserId: string,
  noteLocal: string,
): Promise<boolean> {
  const closed = await closeTicketWithAuthor(db, tenantId, caseId, {
    desfecho: 'sem_necessidade',
    nota: noteLocal,
    autor: { kind: 'human', userId: actorUserId },
  });
  if (!closed) return false;
  await resolveCaseNotices(db, tenantId, caseId);
  return true;
}


export async function resolveCaseNotices(
  db: Queryable,
  tenantId: string,
  caseId: string,
): Promise<number> {
  const { rowCount } = await db.query(
    `update agent_inbox_items
        set status = 'resolved', resolved_at = now()
      where organization_id = $1 and ref_id = $2 and status in ('open','ack')`,
    [tenantId, caseId],
  );
  return rowCount ?? 0;
}


export function buildCaseSummary(caseRow: { title: string; summary: string; blocker: string }): string {
  return `${caseRow.title}\n${caseRow.summary}\nBloqueio: ${caseRow.blocker}`;
}
