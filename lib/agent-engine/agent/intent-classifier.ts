/**
 * Classificador de intenção do Intent Router (Fase 3 — Task 3). Roda um modelo
 * BARATO (router.classifierModel, config da org via ai_routers) pelo MESMO seam …
 */
import type pg from 'pg';

import { extrairObjetoJsonDoTexto } from '@/lib/agent-engine/texto/extrair-json-do-texto';
import { contextoDoClassificador, type ClassifierContextMessage } from '@/lib/ai/classifier-context';

import type { Logger } from '../obs/logger';
import { runModelCall, type LlmEdgeConfig } from '../edge/llm/run-model-call';
import { CABECALHO_DOS_FATOS_NO_PROMPT, formatarFatosDoCrm, type FatosDoCrm } from '@/lib/leads/fatos-do-crm-no-prompt';
import type { LoadedRouter, RouterMember } from './router-config';

export interface IntentVerdict {
  intentName: string | null;
  confidence: number;
  /**
   * A saída não era uma resposta: sem JSON, JSON inválido, sem intenção, ou uma
   * intenção fora da lista.
   */
  falhou?: true;
}

export type { ClassifierContextMessage } from '@/lib/ai/classifier-context';

/** Instrução final fixa — pede JSON estrito, marcador estável pros testes/prompt. */
const JSON_INSTRUCTION =
  'Reply ONLY JSON: {"intent": "<exact name of an intent from the list or none>", "confidence": <0 to 1>}';

/**
 * `recentMessages` é histórico curto (poucas mensagens, mais antiga → mais
 * recente), NUNCA a conversa inteira:
 */
export function buildClassifierPrompt(
  members: RouterMember[],
  signal: string,
  recentMessages: ClassifierContextMessage[] = [],
  /**
   * Fatos do CRM do contato (#3917): funis/etapas com negócio ABERTO e
   * etiquetas.
   */
  fatosDoCrm?: FatosDoCrm | null,
): string {
  const list = members
    .map((m) => {
      const examples = m.examples.length > 0 ? ` Exemplos: ${m.examples.join('; ')}.` : '';
      return `- ${m.intentName}: ${m.intentDescription}.${examples}`;
    })
    .join('\n');
  const contexto =
    recentMessages.length > 0
      ? [
          '',
          'Recent conversation context (oldest first — only to disambiguate, it\'s NOT what to classify):',
          ...contextoDoClassificador(recentMessages, 16).map((m) => `${m.direction === 'inbound' ? 'Lead' : 'Agent'}: ${m.body}`),
        ]
      : [];
  // Entre o histórico e a mensagem: são fatos do CONTATO (quem ele é), não do
  // turno.
  const textoDosFatos = formatarFatosDoCrm(fatosDoCrm);
  const fatos =
    textoDosFatos === ''
      ? []
      : [
          '',
          CABECALHO_DOS_FATOS_NO_PROMPT,
          textoDosFatos,
        ];
  return [
    'You\'re an auxiliary intent classifier (you DON\'T reply to the lead).',
    'Possible intents:',
    list,
    '- none: none of the intents above applies.',
    ...contexto,
    ...fatos,
    '',
    'Lead message to classify:',
    signal,
    '',
    JSON_INSTRUCTION,
  ].join('\n');
}

/**
 * Parse tolerante via `extrairJsonDoTexto` (cerca de código, prosa em volta e
 * repetição do objeto).
 */
export function parseIntentVerdict(text: string, members: RouterMember[]): IntentVerdict {
  const nullVerdict: IntentVerdict = { intentName: null, confidence: 0, falhou: true };

  const parsed = extrairObjetoJsonDoTexto(text);
  if (parsed === null || typeof parsed !== 'object') {
    return nullVerdict;
  }
  const raw = parsed as { intent?: unknown; confidence?: unknown };
  const confidence = typeof raw.confidence === 'number' && !Number.isNaN(raw.confidence)
    ? Math.min(1, Math.max(0, raw.confidence))
    : 0;

  if (typeof raw.intent !== 'string') return nullVerdict;
  if (raw.intent === 'none') return { intentName: null, confidence };
  const known = members.some((m) => m.intentName === raw.intent);
  if (!known) return nullVerdict;

  return { intentName: raw.intent, confidence };
}

export interface ClassifyIntentDeps {
  log: Logger;
  runModelCall?: typeof runModelCall;
}

export async function classifyIntent(
  db: pg.Pool,
  llmCfg: LlmEdgeConfig,
  input: {
    tenantId: string;
    /** null quando não há contact_id real (ex.: classificação de teste na UI) — vira contact_id null em llm_calls, nunca um uuid inventado (violaria a FK). */
    leadId: string | null;
    /** null quando não há job_queue real por trás da chamada (mesma razão de leadId). */
    jobId: string | null;
    router: LoadedRouter;
    signal: string;
    /** Últimas mensagens ANTERIORES ao signal, mais antiga → mais recente. Default []. */
    recentMessages?: ClassifierContextMessage[];
    /**
     * Fatos do CRM do contato (#3917). Quem lê o banco é o CHAMADOR
     * (`resolve-turn-agent.ts`), não este módulo:
     */
    fatosDoCrm?: FatosDoCrm | null;
  },
  deps: ClassifyIntentDeps,
): Promise<IntentVerdict | null> {
  const call = deps.runModelCall ?? runModelCall;
  try {
    const { result } = await call(
      db,
      llmCfg,
      {
        tenantId: input.tenantId,
        leadId: input.leadId,
        jobId: input.jobId,
        purpose: 'intent_router',
        // Sem modelo próprio ("Automático"), não passa nenhum: o seam resolve
        // pelo painel de provedores ou pelo padrão da organização.
        ...(input.router.classifierModel ? { model: input.router.classifierModel } : {}),
        // Sem isto, o modelo do roteador viaja para o provedor da ORG:
        ...(input.router.classifierProvider
          ? { llmOverride: { provider: input.router.classifierProvider } }
          : {}),
        messages: [
          {
            role: 'user',
            content: buildClassifierPrompt(input.router.members, input.signal, input.recentMessages ?? [], input.fatosDoCrm ?? null),
          },
        ],
      },
      { log: deps.log },
    );
    return parseIntentVerdict(result.text, input.router.members);
  } catch (err) {
    // Falha do classificador NUNCA derruba o turno — chamador cai no fallback do router.
    deps.log.warn('intent-classifier: falha ao classificar intenção — turno cai no fallback', {
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}
