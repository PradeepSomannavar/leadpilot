
import type pg from 'pg';

import type { Logger } from '../obs/logger';
import type { Queryable } from '../queue/queue';
import type { ProviderRegistry } from '../edge/llm/providers';
import { LlmBudgetExceededError, runModelCall, type LlmEdgeConfig } from '../edge/llm/run-model-call';
import type { LlmResolveOverride } from '../edge/llm/credentials';
import type { LeadContext } from '../edge/crm/get-lead-context';
import { LEAD_STAGES, type LeadStage } from './lead-state';


export interface StageClassifierKnobs {

  model?: string;
}


export const STAGE_CLASSIFIER_INSTRUCTION =
  `You're an auxiliary sales pipeline stage classifier (you DON'T reply to the lead). Based on the summary, the conversation above and the current stage, say which stage the conversation is in NOW. Stage definitions:
- new: lead just arrived, still without real dialogue (only a first "hi"/generic question, without context).
- contacted: there has been an initial exchange and rapport, but the lead hasn't revealed a concrete need or pain yet.
- qualifying: the lead is revealing need, context, pains or size of the operation (discovery in progress).
- qualified: budget, decision authority, need and timeline (BANT) already confirmed — ready for a proposal.
- negotiating: there's a proposal/price/terms on the table and the lead is discussing value, discount, installments.
- won: the lead explicitly closed/accepted (will sign, pay, issue an invoice).
- lost: the lead declined, gave up or asked to stop being contacted.
Reply with ONLY one word — the exact name of the stage, in English. No explanation, no punctuation.`;


export const MENSAGENS_PARA_O_ESTAGIO = 10;

const CHARACTERS_BY_MESSAGE = 600;


export function buildClassifierMessage(
  context: LeadContext,
  currentStage: LeadStage,
  resumo: string | null = null,
): string {
  const recent = context.messages.slice(-MENSAGENS_PARA_O_ESTAGIO).map((m) => {
    const who = m.direction === 'inbound' ? 'cliente' : 'loja';
    const textLocal =
      m.body.length > CHARACTERS_BY_MESSAGE ? `${m.body.slice(0, CHARACTERS_BY_MESSAGE)}…` : m.body;
    return `${who}: ${textLocal}`;
  });
  const proposal = context.last_proposal;
  return [
    '## Current pipeline stage (record)',
    currentStage,
    ...(resumo !== null && resumo.trim() !== ''
      ? ['', '## Summary of what came before', resumo.trim()]
      : []),
    ...(proposal != null
      ? [
          '',
          '## Last proposal',
          proposal.decision_reason
            ? `${proposal.status} (motivo: ${proposal.decision_reason})`
            : proposal.status,
        ]
      : []),
    '',
    '## Recent conversation (from oldest to newest)',
    ...recent,
    '',
    STAGE_CLASSIFIER_INSTRUCTION,
  ].join('\n');
}


export function parseStageSuggestion(text: string): LeadStage | null {
  const norm = text.toLowerCase();
  for (const stage of LEAD_STAGES) {
    if (new RegExp(`\\b${stage}\\b`).test(norm)) {
      return stage;
    }
  }
  return null;
}


export async function classifyStage(
  db: pg.Pool,
  cfg: LlmEdgeConfig,
  ids: { tenantId: string; leadId: string | null; jobId?: string },
  args: {
    context: LeadContext;
    currentStage: LeadStage;

    resumo?: string | null;
    model?: string;
    llmOverride?: LlmResolveOverride;
  },
  deps: { registry?: ProviderRegistry; log: Logger },
): Promise<LeadStage | null> {
  let call: Awaited<ReturnType<typeof runModelCall>>;
  try {
    call = await runModelCall(
      db,
      cfg,
      {
        tenantId: ids.tenantId,
        leadId: ids.leadId,
        ...(ids.jobId !== undefined ? { jobId: ids.jobId } : {}),
        purpose: 'stage_classifier',


        reasoning: 'none',
        ...(args.model !== undefined ? { model: args.model } : {}),
        ...(args.llmOverride !== undefined ? { llmOverride: args.llmOverride } : {}),
        messages: [
          { role: 'user', content: buildClassifierMessage(args.context, args.currentStage, args.resumo ?? null) },
        ],
      },
      { registry: deps.registry, log: deps.log },
    );
  } catch (err) {


    if (err instanceof LlmBudgetExceededError) throw err;
    // Sem PII: a mensagem do erro é do fornecedor/config, nunca o texto do lead.
    deps.log.warn('stage-classifier falhou — turno segue sem sugestão de estágio', {
      error: (err instanceof Error ? err.message : String(err)).slice(0, 200),
    });
    return null;
  }
  const suggestion = parseStageSuggestion(call.result.text);
  if (suggestion === null) {
    // aux batch sem estágio reconhecível NÃO é incidente do turno: sem PII, só o aviso.
    deps.log.warn(
      'stage-classifier: saída do modelo auxiliar sem estágio reconhecível — turno segue sem hint',
    );
  }
  return suggestion;
}


export function renderStageHint(suggestion: LeadStage, currentStage: LeadStage): string {
  return [
    '## Automatic stage suggestion (auxiliary classifier — only a HINT)',
    `A cheap classifier estimates the conversation is in the "${suggestion}" stage (the current pipeline record is "${currentStage}"). This is only a suggestion: YOU decide. If you agree there was REAL progress, confirm it with the update_lead_state tool (only the next valid stage, with evidence). If there was no progress, ignore the suggestion.`,
  ].join('\n');
}

export interface StageDivergence {

  suggested: LeadStage;

  confirmed: LeadStage;
}

/**
 * Grava a divergência classificador×modelo como candidato ao golden set
 * (SalesGPT/blueprint 7.6) — LINHA em `golden_candidates` (migration 0428, issue …
 */
export async function recordStageDivergenceCandidate(
  db: Queryable,
  trace: {
    tenantId: string;
    leadId: string;
    jobId: string;
    divergence: StageDivergence;
  },
  log: Logger,
): Promise<void> {
  const { suggested, confirmed } = trace.divergence;
  try {
    await db.query(
      `insert into public.golden_candidates
         (organization_id, lead_id, job_id, fonte, estagio_sugerido, estagio_confirmado)
       values ($1, $2, $3, 'stage_classifier_divergence', $4, $5)
       on conflict do nothing`,
      [trace.tenantId, trace.leadId, trace.jobId, suggested, confirmed],
    );
  } catch (errorLocal) {
    log.warn('candidato ao golden set não gravado (divergência de estágio)', {
      suggested,
      confirmed,
      erro: errorLocal instanceof Error ? errorLocal.message : String(errorLocal),
    });
    return;
  }
  // PII fora do log: só os nomes dos estágios (nunca o sinal).
  log.info('candidato ao golden set registrado (divergência de estágio classificador×modelo)', {
    suggested,
    confirmed,
  });
}
