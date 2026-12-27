
import { z } from 'zod';
import type pg from 'pg';

import { readableDuration, agendaRetorno } from '@/lib/followup/return';
import { criaRetornoDbPg } from '@/lib/followup/postgres-return';
import { emitAgentActivityForContact } from '@/lib/leads/agent-activity';

import { findForbiddenKey, zodIssuesSummary } from './lead-state';


export interface FollowupWindowKnobs {

  minAheadMs: number;

  maxAheadMs: number;

  staggerWindowMs: number;
}


export const scheduleFollowupInputSchema = z.strictObject({
  reason: z.string().min(1).max(500),
  promised_at: z.string().min(1).max(64),
  promise: z.string().min(1).max(1_000),
  context_snapshot: z.string().max(4_000).nullable().optional(),


  lead_id: z.string().max(64).nullable().optional(),
});
export type ScheduleFollowupInput = z.infer<typeof scheduleFollowupInputSchema>;

export type ScheduleFollowupResult =
  | { ok: true; cronJobId: string; promisedAt: Date; message: string }
  | {
      ok: false;
      error: {
        code: 'invalid_payload' | 'promised_at_in_past' | 'promised_at_out_of_window' | 'already_pending';
        message: string;
      };
    };

const PAYLOAD_TEACHING =
  "Accepted fields: reason (why schedule), promised_at (ISO 8601 date of the follow-up, in the future), promise (what you promised the lead), context_snapshot (short context for the future run), lead_id (optional: this customer's deal the follow-up belongs to) — nothing else. Customer and organization come from the runtime; lead_id only chooses AMONG this customer's deals.";

function teachInvalidPayload(issues: string): ScheduleFollowupResult {
  return {
    ok: false,
    error: { code: 'invalid_payload', message: `invalid payload in schedule_followup (${issues}). ${PAYLOAD_TEACHING}` },
  };
}


export async function applyScheduleFollowup(
  db: pg.Pool,
  cfg: { clock: () => Date; knobs: FollowupWindowKnobs },
  ids: {
    tenantId: string;
    leadId: string;
    agentId?: string | null;

    pipelineIds?: readonly string[] | null;
  },
  rawInput: unknown,
): Promise<ScheduleFollowupResult> {
  const forbidden = findForbiddenKey(rawInput);
  if (forbidden !== null) {
    return teachInvalidPayload(`unrecognized fields: ${forbidden}`);
  }
  const parsed = scheduleFollowupInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    return teachInvalidPayload(zodIssuesSummary(parsed.error));
  }
  const input = parsed.data;


  const now = cfg.clock();
  const result = await agendaRetorno(
    criaRetornoDbPg(db),
    { agora: now, janela: cfg.knobs },


    { orgId: ids.tenantId, contactId: ids.leadId },
    {
      motivo: input.reason,
      prometidoPara: input.promised_at,
      promessa: input.promise,
      contexto: input.context_snapshot ?? null,
    },
  );

  if (!result.ok) {


    const nowIso = now.toISOString();
    switch (result.codigo) {
      case 'instante_invalido':
        return teachInvalidPayload(
          `promised_at isn't a valid ISO 8601 date. NOW is ${nowIso} — add the requested time frame to this instant and send the absolute result`,
        );
      case 'instante_no_passado':
        return {
          ok: false,
          error: {
            code: 'promised_at_in_past',
            message:
              `the promised date (promised_at) has already passed: NOW is ${nowIso}. Add the agreed time frame to this instant and send the resulting absolute date — don't repeat the same date.`,
          },
        };
      case 'instante_fora_da_janela': {
        const earlyRemaining = new Date(now.getTime() + result.janela.minAheadMs).toISOString();
        const lateRemaining = new Date(now.getTime() + result.janela.maxAheadMs).toISOString();
        return {
          ok: false,
          error: {
            code: 'promised_at_out_of_window',
            message:
              `time outside the acceptable follow-up window. NOW is ${nowIso}; the follow-up has to fall between ${earlyRemaining} and ${lateRemaining} (${readableDuration(result.janela.minAheadMs)} to ${readableDuration(result.janela.maxAheadMs)} from now).`,
          },
        };
      }
      case 'ja_existe_retorno': {


        const when = result.existente?.prometidoPara ?? null;
        return {
          ok: false,
          error: {
            code: 'already_pending',
            message:
              `this lead ALREADY has a follow-up scheduled${when ? ` para ${when}` : ''} — don't schedule another one (avoids bombarding the lead with repeated confirmations). If you need to change the time, end the turn; the existing follow-up will trigger at the agreed time. ALWAYS use an ABSOLUTE date (e.g.: "2026-07-25T13:00:00Z"), never a relative one like "tomorrow" — the promise is read days later and "tomorrow" makes no sense.`,
          },
        };
      }
    }
  }



  await emitAgentActivityForContact({
    pool: db,
    organizationId: ids.tenantId,
    contactId: ids.leadId,
    type: 'followup_scheduled',
    reason: `Follow-up scheduled — ${input.reason}`,
    sourceModule: 'followup',
    sourceId: null,
    agentId: ids.agentId ?? null,
    negocioEscolhido: input.lead_id ?? null,
    escopoDoNegocioEscolhido: ids.pipelineIds ?? null,
    payload: {
      retorno_id: result.retorno.id,
      quando: result.retorno.quando,
      prometido_para: result.retorno.prometidoPara,
    },
  });

  return {
    ok: true,
    cronJobId: result.retorno.id,
    promisedAt: new Date(result.retorno.quando),
    message:
      `follow-up scheduled for ${input.promised_at}. End the turn now; the system will follow up with the lead at the agreed time.`,
  };
}
