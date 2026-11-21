/** Stage-classifier por turno (F3-11; padrão SalesGPT — blueprint 7.1/7.6). */
import type pg from 'pg';

import type { Logger } from '../obs/logger';
import type { Queryable } from '../queue/queue';
import type { ProviderRegistry } from '../edge/llm/providers';
import { LlmBudgetExceededError, runModelCall, type LlmEdgeConfig } from '../edge/llm/run-model-call';
import type { LlmResolveOverride } from '../edge/llm/credentials';
import type { LeadContext } from '../edge/crm/get-lead-context';
import { LEAD_STAGES, type LeadStage } from './lead-state';

/** Knobs do classificador (env STAGE_CLASSIFIER_*; defaults conservadores no .env.example). */
export interface StageClassifierKnobs {
  /**
   * modelo auxiliar BARATO do classificador (STAGE_CLASSIFIER_MODEL). Resolvido pela camada
   * agnóstica (override de `model` no seam F2-23) — NUNCA um id hardcoded;
   */
  model?: string;
}

/** Instrução FIXA do classificador — marcador estável (como CHECKPOINT_INSTRUCTION) p/ os testes. */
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

/** Quantas mensagens recentes o classificador lê — o que veio antes chega pelo resumo. */
export const MENSAGENS_PARA_O_ESTAGIO = 10;
/** Teto por mensagem: um PDF ou transcrição longa não decide estágio pelo tamanho. */
const CARACTERES_POR_MENSAGEM = 600;

/**
 * O que o classificador LÊ: o estágio, o resumo do que veio antes, o desfecho
 * da última proposta e as últimas mensagens em texto corrido.
 */
export function buildClassifierMessage(
  context: LeadContext,
  currentStage: LeadStage,
  resumo: string | null = null,
): string {
  const recentes = context.messages.slice(-MENSAGENS_PARA_O_ESTAGIO).map((m) => {
    const quem = m.direction === 'inbound' ? 'cliente' : 'loja';
    const texto =
      m.body.length > CARACTERES_POR_MENSAGEM ? `${m.body.slice(0, CARACTERES_POR_MENSAGEM)}…` : m.body;
    return `${quem}: ${texto}`;
  });
  const proposta = context.last_proposal;
  return [
    '## Current pipeline stage (record)',
    currentStage,
    ...(resumo !== null && resumo.trim() !== ''
      ? ['', '## Summary of what came before', resumo.trim()]
      : []),
    ...(proposta != null
      ? [
          '',
          '## Last proposal',
          proposta.decision_reason
            ? `${proposta.status} (motivo: ${proposta.decision_reason})`
            : proposta.status,
        ]
      : []),
    '',
    '## Recent conversation (from oldest to newest)',
    ...recentes,
    '',
    STAGE_CLASSIFIER_INSTRUCTION,
  ].join('\n');
}

/**
 * Extrai o estágio sugerido do texto do modelo (tolerante a prosa/pontuação em volta):
 * o PRIMEIRO estágio de LEAD_STAGES que aparece como palavra.
 */
export function parseStageSuggestion(text: string): LeadStage | null {
  const norm = text.toLowerCase();
  for (const stage of LEAD_STAGES) {
    if (new RegExp(`\\b${stage}\\b`).test(norm)) {
      return stage;
    }
  }
  return null;
}

/**
 * Roda o classificador auxiliar pelo seam agnóstico (purpose 'stage_classifier'; budget
 * da org checado ANTES da chamada dentro de runModelCall).
 */
export async function classifyStage(
  db: pg.Pool,
  cfg: LlmEdgeConfig,
  ids: { tenantId: string; leadId: string | null; jobId?: string },
  args: {
    context: LeadContext;
    currentStage: LeadStage;
    /** `rolling_summary` do checkpoint vigente — o que saiu da janela de mensagens. */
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
        // Uma palavra não precisa de raciocínio, e o cliente espera por ele: este
        // classificador roda ANTES da resposta.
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
    // Ver a nota do cabeçalho: dica não é condição de atendimento — menos o orçamento,
    // que a escolta do turno precisa receber para passar a conversa a uma pessoa.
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

/**
 * Bloco de HINT do classificador para o SUFIXO por-lead do prompt (situacional, volátil —
 * depois do prefixo cacheável F2-17). É explicitamente uma DICA:
 */
export function renderStageHint(suggestion: LeadStage, currentStage: LeadStage): string {
  return [
    '## Automatic stage suggestion (auxiliary classifier — only a HINT)',
    `A cheap classifier estimates the conversation is in the "${suggestion}" stage (the current pipeline record is "${currentStage}"). This is only a suggestion: YOU decide. If you agree there was REAL progress, confirm it with the update_lead_state tool (only the next valid stage, with evidence). If there was no progress, ignore the suggestion.`,
  ].join('\n');
}

export interface StageDivergence {
  /** estágio que o classificador auxiliar sugeriu neste turno. */
  suggested: LeadStage;
  /** estágio que o MODELO confirmou via update_lead_state neste turno. */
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
  } catch (erro) {
    log.warn('candidato ao golden set não gravado (divergência de estágio)', {
      suggested,
      confirmed,
      erro: erro instanceof Error ? erro.message : String(erro),
    });
    return;
  }
  // PII fora do log: só os nomes dos estágios (nunca o sinal).
  log.info('candidato ao golden set registrado (divergência de estágio classificador×modelo)', {
    suggested,
    confirmed,
  });
}
