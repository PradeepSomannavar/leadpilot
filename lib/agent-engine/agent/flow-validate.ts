
import type pg from 'pg';

import type { Logger } from '../obs/logger';
import type { ProviderRegistry } from '../edge/llm/providers';
import { runModelCall, type LlmEdgeConfig } from '../edge/llm/run-model-call';
import { respostaTemLastro, valorBateComTipo } from '@/lib/followup/captura-do-fluxo';
import type { ContactFlowFieldType } from '@/lib/followup/graph-schema';
import { extrairObjetoJsonDoTexto } from '@/lib/agent-engine/texto/extrair-json-do-texto';
import type { AuxModelArgs } from './aux-model-args';


export interface PerguntaDoFluxo {
  key: string;
  label: string;
  question?: string | undefined;
  type: ContactFlowFieldType;
  options?: string[] | undefined;
}


export interface MensagemDoContexto {
  de: 'cliente' | 'loja';
  texto: string;
}


export interface RespostaDoFluxo {
  campo: string;
  valor: string;
}

export type LeituraDaResposta =
  | { resultado: 'respondeu'; respostas: RespostaDoFluxo[] }
  | { resultado: 'nao_respondeu' }
  /** O validador não pôde ser usado (modelo/chave ausente, saída ilegível). */
  | { resultado: 'indefinido' };

const INSTRUCTION =
  "You're an auxiliary validator for a sales system (you DON'T talk to the customer). You receive the pending QUESTIONS (there may be several), the DATA already filled in (which may be corrected) and the LATEST messages of the conversation. Your task: decide WHICH pending questions the CUSTOMER's most recent message answers AND/OR which data already filled in it corrects. IMPORTANT: the customer may answer MORE THAN ONE question in the SAME message, and in ANY order — return ALL the ones they answered, each with its key. Reply ONLY with JSON: {\"respostas\":[{\"campo\":\"<key>\",\"valor\":\"<data>\"}]}. If they didn't answer any and didn't correct any, return {\"respostas\":[]}. Use the field's KEY in `campo`. Rules for `valor`: yes/no → \"true\"/\"false\"; number → digits only (no \"km\", \"year\", \"$\"); date → \"YYYY-MM-DD\"; choice → exactly one of the options; free text → the concise excerpt. DON'T treat a generic INTENTION as an answer: if the message only says they want to give/see/trade something (\"I want to trade in a motorcycle\", \"I want to change motorcycles\", \"I'm interested\") WITHOUT saying WHICH, the field that expects specific data (a model, a year, an amount) was NOT answered — return {\"respostas\":[]}. Only answer if the message brings the specific DATA. DON'T make things up, DON'T complete and DON'T answer on your own.";


export function montarMensagemDoValidador(
  questions: readonly PerguntaDoFluxo[],
  filled: readonly { key: string; label: string; valor: string }[],
  messagesLocal: readonly MensagemDoContexto[],
  exhausted: readonly PerguntaDoFluxo[] = [],
): string {
  const fields = (p: PerguntaDoFluxo): string => {
    const optionsLocal =
      p.type === 'select' && (p.options?.length ?? 0) > 0 ? ` (one of: ${p.options!.join(', ')})` : '';
    return `${p.question?.trim() || p.label} (chave: ${p.key}, tipo: ${p.type}${optionsLocal})`;
  };
  const conversation = messagesLocal
    .slice(-6)
    .map((m) => `- ${m.de === 'cliente' ? 'CLIENTE' : 'LOJA'}: ${m.texto}`)
    .join('\n');
  return [
    INSTRUCTION,
    '',
    '## Pending questions (the ones not answered yet)',
    questions.length === 0 ? '(nenhuma)' : questions.map((p) => `- ${fields(p)}`).join('\n'),
    '',
    '## Data already filled in (correctable)',
    filled.length === 0
      ? '(nenhum)'
      : filled.map((p) => `- ${p.label} (chave: ${p.key}): ${p.valor}`).join('\n'),

    ...(exhausted.length > 0
      ? [
          '',
          '## Fields closed for no answer (ONLY include them if the message provides them)',
          exhausted.map((p) => `- ${fields(p)}`).join('\n'),
        ]
      : []),
    '',
    '## Latest messages (the most recent is the one that matters)',
    conversation,
  ].join('\n');
}


export function parseLeituraDoValidador(textLocal: string): { respostas: RespostaDoFluxo[] } | null {
  const raw = extrairObjetoJsonDoTexto(textLocal);
  if (raw === null || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  if (Array.isArray(obj.respostas)) {
    const replies = obj.respostas
      .map((r) => {
        const item = (r ?? {}) as Record<string, unknown>;
        const field = typeof item.campo === 'string' ? item.campo.trim() : '';
        const value = typeof item.valor === 'string' ? item.valor.trim() : '';
        return { campo: field, valor: value };
      })
      .filter((r) => r.campo !== '');
    return { respostas: replies };
  }

  if (typeof obj.respondeu === 'boolean') {
    const fieldLocal = typeof obj.campo === 'string' ? obj.campo.trim() : '';
    const valueLocal = typeof obj.valor === 'string' ? obj.valor.trim() : '';
    return { respostas: obj.respondeu && fieldLocal !== '' ? [{ campo: fieldLocal, valor: valueLocal }] : [] };
  }
  return null;
}


export async function validarRespostaDoFluxo(
  db: pg.Pool,
  cfg: LlmEdgeConfig,
  ids: { tenantId: string; leadId: string; jobId: string },
  args: {
    perguntas: readonly PerguntaDoFluxo[];

    preenchidos: readonly {
      key: string;
      label: string;
      valor: string;
      type?: ContactFlowFieldType;
      options?: string[] | undefined;
    }[];

    esgotados?: readonly PerguntaDoFluxo[] | undefined;
    mensagens: readonly MensagemDoContexto[];

    textoAtual?: string | null;

    perguntaAtual?: string | null;
  },
  deps: {
    registry?: ProviderRegistry;
    log: Logger;

    aux?: AuxModelArgs;
  },
): Promise<LeituraDaResposta> {

  if (
    args.perguntas.length === 0 &&
    args.preenchidos.length === 0 &&
    (args.esgotados?.length ?? 0) === 0
  ) {
    return { resultado: 'nao_respondeu' };
  }
  let textLocal2: string;
  try {
    const call = await runModelCall(
      db,
      cfg,
      {
        tenantId: ids.tenantId,
        leadId: ids.leadId,
        jobId: ids.jobId,
        purpose: 'flow_validate',
        ...(deps.aux ?? {}),
        messages: [
          {
            role: 'user',
            content: montarMensagemDoValidador(
              args.perguntas,
              args.preenchidos,
              args.mensagens,
              args.esgotados ?? [],
            ),
          },
        ],
      },
      { registry: deps.registry, log: deps.log },
    );
    textLocal2 = call.result.text;
  } catch {
    return { resultado: 'indefinido' };
  }

  const read = parseLeituraDoValidador(textLocal2);
  if (read === null) return { resultado: 'indefinido' };

  const textOfCustomer =
    args.textoAtual ?? [...args.mensagens].reverse().find((m) => m.de === 'cliente')?.texto ?? '';
  const valid: RespostaDoFluxo[] = [];
  const seen = new Set<string>();
  for (const r of read.respostas) {


    const pending = args.perguntas.find((p) => p.key === r.campo);
    const filledLocal = args.preenchidos.find((p) => p.key === r.campo);
    const exhaustedLocal = (args.esgotados ?? []).find((p) => p.key === r.campo);
    const target = pending ?? filledLocal ?? exhaustedLocal;
    if (target === undefined) continue;
    if (seen.has(r.campo)) continue;

    const fieldForValidate = {
      key: target.key,
      label: target.label,
      type: target.type ?? ('text' as const),
      ...(target.options !== undefined ? { options: target.options } : {}),
    };
    if (!valorBateComTipo(fieldForValidate, r.valor)) continue;

    if (
      !respostaTemLastro(fieldForValidate, r.valor, textOfCustomer, {
        perguntaAtual: pending !== undefined && pending.key === (args.perguntaAtual ?? null),
      })
    ) {
      continue;
    }
    seen.add(r.campo);

    valid.push({ campo: r.campo, valor: fieldForValidate.type === 'cpf' ? r.valor.replace(/\D/g, '') : r.valor });
  }

  if (valid.length === 0) return { resultado: 'nao_respondeu' };
  return { resultado: 'respondeu', respostas: valid };
}
