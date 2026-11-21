/** lead_state — estado do funil por lead (F2-10; migration 0008). */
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

/** Whitelist EXATA do que o modelo pode marcar — .strict() rejeita o resto. */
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

// "Responder o cliente" não é próxima ação: o agente já responde a cada
// mensagem, e a frase ocuparia a faixa do card (a proposta, com Aprovar e …
const VERBOS_DE_RESPOSTA = new Set(['responder', 'atender', 'retornar', 'respond', 'reply', 'answer', 'serve']);
const SO_FIGURANTES = new Set([
  'cliente',
  'lead',
  'contato',
  'mensagem',
  'duvida',
  'pergunta',
  'agora',
  'logo',
  // inglês
  'client',
  'customer',
  'contact',
  'message',
  'question',
  'now',
]);
const DE_LIGACAO = new Set([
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
  // espanhol
  'al',
  'el',
  'la',
  'los',
  'las',
  'del',
  // inglês
  'to',
  'the',
  'an',
  's',
  'new',
  'last',
  'latest',
]);

/** A frase é só "responder o cliente" (ou equivalente): não é próxima ação. */
export function proximaAcaoGenerica(texto: string): boolean {
  const [verbo, ...resto] = texto
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((p) => p !== '' && !DE_LIGACAO.has(p));
  return (
    verbo !== undefined && VERBOS_DE_RESPOSTA.has(verbo) && resto.every((p) => SO_FIGURANTES.has(p))
  );
}

export interface LeadStateRow {
  id: string;
  organization_id: string;
  contact_id: string;
  stage: LeadStage;
  qualification: Record<string, string>;
  next_action: string | null;
  /** Identidade da proposta corrente — ver migration 0073 e o upsert abaixo. */
  next_action_seq: number;
  updated_at: Date;
}

export type LeadStateUpdateResult =
  | {
      ok: true;
      state: LeadStateRow;
      /** null = update sem mudança de estágio (inclui o no-op idempotente). */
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

// Zod v4 DROPA chaves __proto__ silenciosamente (hardening próprio) em vez de
// acusá-las em unrecognized_keys — aqui o acceptance exige REJEIÇÃO com ensino …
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

/**
 * Aplica um update marcado pelo modelo: valida whitelist + transição, faz upsert
 * do estado e (se houve avanço) grava a transição no histórico — upsert e append …
 */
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

  // A frase que não diz nada não é gravada — o resto da chamada vale (a mesma
  // chamada pode marcar avanço de estágio) e o modelo recebe o aviso na resposta …
  const generica = typeof input.next_action === 'string' && proximaAcaoGenerica(input.next_action);
  const novaProximaAcao = generica ? undefined : input.next_action;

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
    novaProximaAcao !== undefined ? novaProximaAcao : (current?.next_action ?? null);

  // `next_action_seq` só avança quando a próxima ação é REESCRITA nesta chamada
  // ($6), e avança mesmo que o texto novo seja idêntico ao anterior:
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
    novaProximaAcao !== undefined,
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
  // O aviso vai na `message`, que é de onde o modelo lê o desfecho da
  // ferramenta. Recusar a chamada inteira seria pior:
  const avisoDaGenerica = generica
    ? " The next action was NOT saved: replying to the customer is what you already do with every message. Save next_action only when there's a concrete action (what, and by when); without one, don't send the field."
    : '';
  return { ok: true, state, transition, message: message + avisoDaGenerica };
}
