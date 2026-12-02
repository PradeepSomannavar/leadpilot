
import { z } from 'zod';

import type { Queryable } from '../queue/queue';

export const LEAD_STAGES = [
  'new',
  'contacted',
  'qualifying',
  'qualified',
  'negotiating',
  'won',
  'lost',
] as const;
export type LeadStage = (typeof LEAD_STAGES)[number];

/** Grafo de transições v0 — fonte única; o CHECK da 0008 é só backstop. */
export const LEAD_STAGE_TRANSITIONS: Readonly<Record<LeadStage, readonly LeadStage[]>> = {
  new: ['contacted', 'lost'],
  contacted: ['qualifying', 'lost'],
  qualifying: ['qualified', 'lost'],
  qualified: ['negotiating', 'lost'],
  negotiating: ['won', 'lost'],
  won: [],
  lost: [],
};

export function isValidTransition(from: LeadStage, to: LeadStage): boolean {
  return LEAD_STAGE_TRANSITIONS[from].includes(to);
}


export const updateLeadStateInputSchema = z.strictObject({
  stage: z.enum(LEAD_STAGES).optional(),
  qualification: z
    .strictObject({
      budget: z.string().max(300).optional(),
      authority: z.string().max(300).optional(),
      need: z.string().max(300).optional(),
      timeline: z.string().max(300).optional(),
    })
    .optional(),
  next_action: z.string().max(500).nullable().optional(),
  reason: z.string().max(500).optional(),
});
export type UpdateLeadStateInput = z.infer<typeof updateLeadStateInputSchema>;



const VERBS_OF_REPLY = new Set(['responder', 'atender', 'retornar', 'respond', 'reply', 'answer', 'serve']);
const ONLY_EXTRAS = new Set([
  'cliente',
  'lead',
  'contato',
  'mensagem',
  'duvida',
  'pergunta',
  'agora',
  'logo',

  'client',
  'customer',
  'contact',
  'message',
  'question',
  'now',
]);
const OF_CALL = new Set([
  'a',
  'as',
  'o',
  'os',
  'ao',
  'aos',
  'do',
  'da',
  'de',
  'para',
  'pro',
  'pra',
  'nova',
  'ultima',

  'al',
  'el',
  'la',
  'los',
  'las',
  'del',

  'to',
  'the',
  'an',
  's',
  'new',
  'last',
  'latest',
]);


export function proximaAcaoGenerica(text: string): boolean {
  const [verb, ...rest] = text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((p) => p !== '' && !OF_CALL.has(p));
  return (
    verb !== undefined && VERBS_OF_REPLY.has(verb) && rest.every((p) => ONLY_EXTRAS.has(p))
  );
}

export interface LeadStateRow {
  id: string;
  organization_id: string;
  contact_id: string;
  stage: LeadStage;
  qualification: Record<string, string>;
  next_action: string | null;

  next_action_seq: number;
  updated_at: Date;
}

export type LeadStateUpdateResult =
  | {
      ok: true;
      state: LeadStateRow;

      transition: { from: LeadStage; to: LeadStage; reason?: string } | null;
      message: string;
    }
  | { ok: false; error: { code: 'invalid_payload' | 'invalid_transition'; message: string } };

function teachInvalidTransition(current: LeadStage, to: LeadStage): LeadStateUpdateResult {
  const valid = LEAD_STAGE_TRANSITIONS[current];
  const options =
    valid.length > 0
      ? `From "${current}" the valid moves are: ${valid.map((s) => `"${s}"`).join(', ')}.`
      : `"${current}" is a terminal stage — there are no possible transitions.`;
  return {
    ok: false,
    error: {
      code: 'invalid_transition',
      message:
        `invalid stage transition: the lead is in "${current}" and "${to}" isn't an allowed move (going back or skipping in the pipeline is forbidden). ${options} Mark only the next real move.`,
    },
  };
}

const PAYLOAD_TEACHING =
  "Accepted fields: stage, qualification {budget, authority, need, timeline}, next_action, reason — nothing else. Lead and organization come from the runtime, never from the tool payload.";

function teachInvalidPayload(issues: string): LeadStateUpdateResult {
  return {
    ok: false,
    error: {
      code: 'invalid_payload',
      message: `invalid payload in update_lead_state (${issues}). ${PAYLOAD_TEACHING}`,
    },
  };
}

export function zodIssuesSummary(error: z.ZodError): string {
  // Só NOMES de campos/códigos na mensagem — nunca valores (podem carregar PII).
  return error.issues
    .map((i) =>
      i.code === 'unrecognized_keys'
        ? `unrecognized fields: ${i.keys.join(', ')}`
        : `${i.path.join('.') || '(raiz)'}: ${i.code}`,
    )
    .join('; ');
}



const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function findForbiddenKey(value: unknown): string | null {
  if (value === null || typeof value !== 'object') {
    return null;
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    if (FORBIDDEN_KEYS.has(key)) {
      return key;
    }
    const nested = findForbiddenKey((value as Record<string, unknown>)[key]);
    if (nested !== null) {
      return nested;
    }
  }
  return null;
}

export async function getLeadState(
  db: Queryable,
  tenantId: string,
  leadId: string,
): Promise<LeadStateRow | null> {
  const { rows } = await db.query<LeadStateRow>(
    'select * from lead_state where organization_id = $1 and contact_id = $2',
    [tenantId, leadId],
  );
  return rows[0] ?? null;
}


export async function applyLeadStateUpdate(
  db: Queryable,
  ids: { tenantId: string; leadId: string; jobId?: string | null },
  rawInput: unknown,
): Promise<LeadStateUpdateResult> {
  const forbidden = findForbiddenKey(rawInput);
  if (forbidden !== null) {
    return teachInvalidPayload(`unrecognized fields: ${forbidden}`);
  }
  const parsed = updateLeadStateInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    return teachInvalidPayload(zodIssuesSummary(parsed.error));
  }
  const input = parsed.data;



  const generic = typeof input.next_action === 'string' && proximaAcaoGenerica(input.next_action);
  const newNextAction = generic ? undefined : input.next_action;

  const current = await getLeadState(db, ids.tenantId, ids.leadId);
  const currentStage: LeadStage = current?.stage ?? 'new';

  let transition: { from: LeadStage; to: LeadStage; reason?: string } | null = null;
  let noop = false;
  if (input.stage !== undefined && input.stage !== currentStage) {
    if (!isValidTransition(currentStage, input.stage)) {
      return teachInvalidTransition(currentStage, input.stage);
    }
    transition = { from: currentStage, to: input.stage, ...(input.reason !== undefined ? { reason: input.reason } : {}) };
  } else if (input.stage !== undefined) {
    noop = true;
  }

  const nextStage = transition?.to ?? currentStage;
  const qualification = { ...(current?.qualification ?? {}), ...(input.qualification ?? {}) };
  const nextAction =
    newNextAction !== undefined ? newNextAction : (current?.next_action ?? null);



  const upsert = `
    insert into lead_state (organization_id, contact_id, stage, qualification, next_action, next_action_seq)
    values ($1, $2, $3, $4::jsonb, $5, case when $6::boolean then 1 else 0 end)
    on conflict (organization_id, contact_id) do update
      set stage = excluded.stage,
          qualification = excluded.qualification,
          next_action = excluded.next_action,
          next_action_seq = lead_state.next_action_seq + case when $6::boolean then 1 else 0 end,
          updated_at = now()
    returning *`;
  const upsertParams = [
    ids.tenantId,
    ids.leadId,
    nextStage,
    JSON.stringify(qualification),
    nextAction,
    newNextAction !== undefined,
  ];

  let state: LeadStateRow;
  if (transition !== null) {
    const { rows } = await db.query<LeadStateRow>(
      `with up as (${upsert}),
       tr as (
         insert into lead_state_transitions (organization_id, contact_id, job_id, from_stage, to_stage, reason)
         values ($1, $2, $7, $8, $3, $9)
       )
       select * from up`,
      [...upsertParams, ids.jobId ?? null, transition.from, transition.reason ?? null],
    );
    state = rows[0]!;
  } else {
    const { rows } = await db.query<LeadStateRow>(upsert, upsertParams);
    state = rows[0]!;
  }

  const message = transition
    ? `state updated: the lead moved from "${transition.from}" to "${transition.to}".`
    : noop
      ? `the lead is already in "${currentStage}" — nothing to change in the stage.`
      : `state updated (stage stays "${currentStage}").`;


  const noticeFromGeneric = generic
    ? " The next action was NOT saved: replying to the customer is what you already do with every message. Save next_action only when there's a concrete action (what, and by when); without one, don't send the field."
    : '';
  return { ok: true, state, transition, message: message + noticeFromGeneric };
}
