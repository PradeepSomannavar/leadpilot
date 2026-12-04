
import type pg from 'pg';

import { extractJsonObjectFromText } from '@/lib/agent-engine/texto/extrair-json-do-texto';
import { contextoDoClassificador, type ClassifierContextMessage } from '@/lib/ai/classifier-context';

import type { Logger } from '../obs/logger';
import { runModelCall, type LlmEdgeConfig } from '../edge/llm/run-model-call';
import { CABECALHO_DOS_FATOS_NO_PROMPT, formatarFatosDoCrm, type FatosDoCrm } from '@/lib/leads/fatos-do-crm-no-prompt';
import type { LoadedRouter, RouterMember } from './router-config';

export interface IntentVerdict {
  intentName: string | null;
  confidence: number;

  falhou?: true;
}

export type { ClassifierContextMessage } from '@/lib/ai/classifier-context';


const JSON_INSTRUCTION =
  'Reply ONLY JSON: {"intent": "<exact name of an intent from the list or none>", "confidence": <0 to 1>}';


export function buildClassifierPrompt(
  members: RouterMember[],
  signal: string,
  recentMessages: ClassifierContextMessage[] = [],

  factsOfCrm?: FatosDoCrm | null,
): string {
  const list = members
    .map((m) => {
      const examples = m.examples.length > 0 ? ` Exemplos: ${m.examples.join('; ')}.` : '';
      return `- ${m.intentName}: ${m.intentDescription}.${examples}`;
    })
    .join('\n');
  const context =
    recentMessages.length > 0
      ? [
          '',
          'Recent conversation context (oldest first — only to disambiguate, it\'s NOT what to classify):',
          ...contextoDoClassificador(recentMessages, 16).map((m) => `${m.direction === 'inbound' ? 'Lead' : 'Agent'}: ${m.body}`),
        ]
      : [];


  const textOfFacts = formatarFatosDoCrm(factsOfCrm);
  const facts =
    textOfFacts === ''
      ? []
      : [
          '',
          CABECALHO_DOS_FATOS_NO_PROMPT,
          textOfFacts,
        ];
  return [
    'You\'re an auxiliary intent classifier (you DON\'T reply to the lead).',
    'Possible intents:',
    list,
    '- none: none of the intents above applies.',
    ...context,
    ...facts,
    '',
    'Lead message to classify:',
    signal,
    '',
    JSON_INSTRUCTION,
  ].join('\n');
}


export function parseIntentVerdict(text: string, members: RouterMember[]): IntentVerdict {
  const nullVerdict: IntentVerdict = { intentName: null, confidence: 0, falhou: true };

  const parsed = extractJsonObjectFromText(text);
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

    leadId: string | null;

    jobId: string | null;
    router: LoadedRouter;
    signal: string;

    recentMessages?: ClassifierContextMessage[];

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


        ...(input.router.classifierModel ? { model: input.router.classifierModel } : {}),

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

    deps.log.warn('intent-classifier: falha ao classificar intenção — turno cai no fallback', {
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}
