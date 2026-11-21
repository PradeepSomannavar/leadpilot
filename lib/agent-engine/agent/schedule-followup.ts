/**
 * Tool schedule_followup (F3-02) — o agente agenda o PRÓPRIO retorno ao lead: o
 * motor da continuidade (dor nº 4 do dono).
 */
import { z } from 'zod';
import type pg from 'pg';

import { duracaoLegivel, agendaRetorno } from '@/lib/followup/retorno';
import { criaRetornoDbPg } from '@/lib/followup/retorno-pg';
import { emitAgentActivityForContact } from '@/lib/leads/agent-activity';

import { findForbiddenKey, zodIssuesSummary } from './lead-state';

/** Janela aceitável do retorno agendado pelo agente — knobs (env.ts), nunca constantes. */
export interface FollowupWindowKnobs {
  /** antecedência mínima: promised_at antes disso é "muito cedo" (FOLLOWUP_MIN_AHEAD_MS). */
  minAheadMs: number;
  /** horizonte máximo: promised_at além disso é "muito distante" (FOLLOWUP_MAX_AHEAD_MS). */
  maxAheadMs: number;
  /** janela do stagger determinístico herdada do cron (CRON_STAGGER_WINDOW_MS). */
  staggerWindowMs: number;
}

/** Whitelist EXATA do que o modelo promete — .strict() rejeita o resto (mesmo padrão da F2-10). */
export const scheduleFollowupInputSchema = z.strictObject({
  reason: z.string().min(1).max(500),
  promised_at: z.string().min(1).max(64),
  promise: z.string().min(1).max(1_000),
  context_snapshot: z.string().max(4_000).nullable().optional(),
  // Só a variante de quem tinha `crm_schedule_followup` o mostra ao modelo
  // (`SCHEDULE_FOLLOWUP_COM_NEGOCIO`).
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

/**
 * Valida o payload prometido e cria o cron_job one-shot. Idempotência/exactly-once do
 * DISPARO é da F3-01 (scheduleCronJob + tickCron);
 */
export async function applyScheduleFollowup(
  db: pg.Pool,
  cfg: { clock: () => Date; knobs: FollowupWindowKnobs },
  ids: {
    tenantId: string;
    leadId: string;
    agentId?: string | null;
    /** Funis do agente: o `lead_id` escolhido só vale dentro deles. */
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

  // Um relógio só para decidir E para ensinar — ver o ⚠️ das mensagens abaixo.
  const agora = cfg.clock();
  const resultado = await agendaRetorno(
    criaRetornoDbPg(db),
    { agora, janela: cfg.knobs },
    // No harness, "lead" É o contato (inbound-turn: leadId = job.contact_id) — é
    // exatamente o que `cron_jobs.contact_id` guarda.
    { orgId: ids.tenantId, contactId: ids.leadId },
    {
      motivo: input.reason,
      prometidoPara: input.promised_at,
      promessa: input.promise,
      contexto: input.context_snapshot ?? null,
    },
  );

  if (!resultado.ok) {
    // ⚠️ A RECUSA DIZ QUE HORAS SÃO. O modelo não sabe que dia é hoje — medido
    // num turno real:
    const agoraIso = agora.toISOString();
    switch (resultado.codigo) {
      case 'instante_invalido':
        return teachInvalidPayload(
          `promised_at isn't a valid ISO 8601 date. NOW is ${agoraIso} — add the requested time frame to this instant and send the absolute result`,
        );
      case 'instante_no_passado':
        return {
          ok: false,
          error: {
            code: 'promised_at_in_past',
            message:
              `the promised date (promised_at) has already passed: NOW is ${agoraIso}. Add the agreed time frame to this instant and send the resulting absolute date — don't repeat the same date.`,
          },
        };
      case 'instante_fora_da_janela': {
        const cedoDemais = new Date(agora.getTime() + resultado.janela.minAheadMs).toISOString();
        const tardeDemais = new Date(agora.getTime() + resultado.janela.maxAheadMs).toISOString();
        return {
          ok: false,
          error: {
            code: 'promised_at_out_of_window',
            message:
              `time outside the acceptable follow-up window. NOW is ${agoraIso}; the follow-up has to fall between ${cedoDemais} and ${tardeDemais} (${duracaoLegivel(resultado.janela.minAheadMs)} to ${duracaoLegivel(resultado.janela.maxAheadMs)} from now).`,
          },
        };
      }
      case 'ja_existe_retorno': {
        // Guard anti-empilhamento (1 follow-up VIVO por lead): sem isto, o agente
        // marca um "reconfirmar amanhã" a cada turno e o lead vira alvo de N …
        const quando = resultado.existente?.prometidoPara ?? null;
        return {
          ok: false,
          error: {
            code: 'already_pending',
            message:
              `this lead ALREADY has a follow-up scheduled${quando ? ` para ${quando}` : ''} — don't schedule another one (avoids bombarding the lead with repeated confirmations). If you need to change the time, end the turn; the existing follow-up will trigger at the agreed time. ALWAYS use an ABSOLUTE date (e.g.: "2026-07-25T13:00:00Z"), never a relative one like "tomorrow" — the promise is read days later and "tomorrow" makes no sense.`,
          },
        };
      }
    }
  }

  // O RETORNO ENTRA NA TIMELINE DO NEGÓCIO. Antes desta wave, o agendamento feito
  // pelo motor só existia em `cron_jobs`:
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
      retorno_id: resultado.retorno.id,
      quando: resultado.retorno.quando,
      prometido_para: resultado.retorno.prometidoPara,
    },
  });

  return {
    ok: true,
    cronJobId: resultado.retorno.id,
    promisedAt: new Date(resultado.retorno.quando),
    message:
      `follow-up scheduled for ${input.promised_at}. End the turn now; the system will follow up with the lead at the agreed time.`,
  };
}
