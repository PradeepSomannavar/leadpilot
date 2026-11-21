/**
 * VALIDADOR DA RESPOSTA DO FLUXO — um agente dedicado, chamado SÓ quando o
 * fluxo de atendimento está esperando resposta ou o cliente pode estar …
 */
import type pg from 'pg';

import type { Logger } from '../obs/logger';
import type { ProviderRegistry } from '../edge/llm/providers';
import { runModelCall, type LlmEdgeConfig } from '../edge/llm/run-model-call';
import { respostaTemLastro, valorBateComTipo } from '@/lib/followup/captura-do-fluxo';
import type { ContactFlowFieldType } from '@/lib/followup/graph-schema';
import { extrairObjetoJsonDoTexto } from '@/lib/agent-engine/texto/extrair-json-do-texto';
import type { AuxModelArgs } from './aux-model-args';

/** O que o validador enxerga de uma pergunta do fluxo. */
export interface PerguntaDoFluxo {
  key: string;
  label: string;
  question?: string | undefined;
  type: ContactFlowFieldType;
  options?: string[] | undefined;
}

/** Uma linha da conversa que vai no prompt (poucas, recentes). */
export interface MensagemDoContexto {
  de: 'cliente' | 'loja';
  texto: string;
}

/** Uma resposta do cliente a um campo (pendente ou corrigido). */
export interface RespostaDoFluxo {
  campo: string;
  valor: string;
}

export type LeituraDaResposta =
  | { resultado: 'respondeu'; respostas: RespostaDoFluxo[] }
  | { resultado: 'nao_respondeu' }
  /** O validador não pôde ser usado (modelo/chave ausente, saída ilegível). */
  | { resultado: 'indefinido' };

const INSTRUCAO =
  "You're an auxiliary validator for a sales system (you DON'T talk to the customer). You receive the pending QUESTIONS (there may be several), the DATA already filled in (which may be corrected) and the LATEST messages of the conversation. Your task: decide WHICH pending questions the CUSTOMER's most recent message answers AND/OR which data already filled in it corrects. IMPORTANT: the customer may answer MORE THAN ONE question in the SAME message, and in ANY order — return ALL the ones they answered, each with its key. Reply ONLY with JSON: {\"respostas\":[{\"campo\":\"<key>\",\"valor\":\"<data>\"}]}. If they didn't answer any and didn't correct any, return {\"respostas\":[]}. Use the field's KEY in `campo`. Rules for `valor`: yes/no → \"true\"/\"false\"; number → digits only (no \"km\", \"year\", \"$\"); date → \"YYYY-MM-DD\"; choice → exactly one of the options; free text → the concise excerpt. DON'T treat a generic INTENTION as an answer: if the message only says they want to give/see/trade something (\"I want to trade in a motorcycle\", \"I want to change motorcycles\", \"I'm interested\") WITHOUT saying WHICH, the field that expects specific data (a model, a year, an amount) was NOT answered — return {\"respostas\":[]}. Only answer if the message brings the specific DATA. DON'T make things up, DON'T complete and DON'T answer on your own.";

/** Monta a mensagem do modelo. Puro — coberto por teste. */
export function montarMensagemDoValidador(
  perguntas: readonly PerguntaDoFluxo[],
  preenchidos: readonly { key: string; label: string; valor: string }[],
  mensagens: readonly MensagemDoContexto[],
  esgotados: readonly PerguntaDoFluxo[] = [],
): string {
  const campos = (p: PerguntaDoFluxo): string => {
    const opcoes =
      p.type === 'select' && (p.options?.length ?? 0) > 0 ? ` (one of: ${p.options!.join(', ')})` : '';
    return `${p.question?.trim() || p.label} (chave: ${p.key}, tipo: ${p.type}${opcoes})`;
  };
  const conversa = mensagens
    .slice(-6)
    .map((m) => `- ${m.de === 'cliente' ? 'CLIENTE' : 'LOJA'}: ${m.texto}`)
    .join('\n');
  return [
    INSTRUCAO,
    '',
    '## Pending questions (the ones not answered yet)',
    perguntas.length === 0 ? '(nenhuma)' : perguntas.map((p) => `- ${campos(p)}`).join('\n'),
    '',
    '## Data already filled in (correctable)',
    preenchidos.length === 0
      ? '(nenhum)'
      : preenchidos.map((p) => `- ${p.label} (chave: ${p.key}): ${p.valor}`).join('\n'),
    // Campos que o motor ENCERROU por não resposta (teto de tentativas).
    ...(esgotados.length > 0
      ? [
          '',
          '## Fields closed for no answer (ONLY include them if the message provides them)',
          esgotados.map((p) => `- ${campos(p)}`).join('\n'),
        ]
      : []),
    '',
    '## Latest messages (the most recent is the one that matters)',
    conversa,
  ].join('\n');
}

/** Extrai o JSON do modelo (tolerante a prosa/cerca em volta e a JSON REPETIDO). */
export function parseLeituraDoValidador(texto: string): { respostas: RespostaDoFluxo[] } | null {
  const bruto = extrairObjetoJsonDoTexto(texto);
  if (bruto === null || typeof bruto !== 'object') return null;
  const obj = bruto as Record<string, unknown>;
  // Formato novo: { respostas: [{campo, valor}] }.
  if (Array.isArray(obj.respostas)) {
    const respostas = obj.respostas
      .map((r) => {
        const item = (r ?? {}) as Record<string, unknown>;
        const campo = typeof item.campo === 'string' ? item.campo.trim() : '';
        const valor = typeof item.valor === 'string' ? item.valor.trim() : '';
        return { campo, valor };
      })
      .filter((r) => r.campo !== '');
    return { respostas };
  }
  // Compatibilidade: formato antigo { campo, respondeu, valor }.
  if (typeof obj.respondeu === 'boolean') {
    const campo = typeof obj.campo === 'string' ? obj.campo.trim() : '';
    const valor = typeof obj.valor === 'string' ? obj.valor.trim() : '';
    return { respostas: obj.respondeu && campo !== '' ? [{ campo, valor }] : [] };
  }
  return null;
}

/**
 * Valida as respostas contra as perguntas pendentes e os campos corrigíveis.
 * Chama o modelo (ponto `flow_validate`);
 */
export async function validarRespostaDoFluxo(
  db: pg.Pool,
  cfg: LlmEdgeConfig,
  ids: { tenantId: string; leadId: string; jobId: string },
  args: {
    perguntas: readonly PerguntaDoFluxo[];
    /** Campos já preenchidos que ACEITAM correção (o cliente pode mudar). */
    preenchidos: readonly {
      key: string;
      label: string;
      valor: string;
      type?: ContactFlowFieldType;
      options?: string[] | undefined;
    }[];
    /** Campos encerrados por não resposta — aceitos se a mensagem os informar. */
    esgotados?: readonly PerguntaDoFluxo[] | undefined;
    mensagens: readonly MensagemDoContexto[];
    /**
     * A mensagem do cliente que ESTE turno responde. É nela que a resposta
     * precisa ter lastro (`respostaTemLastro`).
     */
    textoAtual?: string | null;
    /**
     * A chave da pergunta que está SENDO FEITA (já perguntada ao cliente). Só
     * ela aceita texto livre e sim/não sem lastro.
     */
    perguntaAtual?: string | null;
  },
  deps: {
    registry?: ProviderRegistry;
    log: Logger;
    /** Modelo e credencial das chamadas auxiliares do turno (`auxModelArgs`). */
    aux?: AuxModelArgs;
  },
): Promise<LeituraDaResposta> {
  // Sem pergunta pendente, sem corrigível e sem encerrado, não há o que validar.
  if (
    args.perguntas.length === 0 &&
    args.preenchidos.length === 0 &&
    (args.esgotados?.length ?? 0) === 0
  ) {
    return { resultado: 'nao_respondeu' };
  }
  let texto: string;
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
    texto = call.result.text;
  } catch {
    return { resultado: 'indefinido' };
  }

  const leitura = parseLeituraDoValidador(texto);
  if (leitura === null) return { resultado: 'indefinido' };

  const textoDoCliente =
    args.textoAtual ?? [...args.mensagens].reverse().find((m) => m.de === 'cliente')?.texto ?? '';
  const validas: RespostaDoFluxo[] = [];
  const vistas = new Set<string>();
  for (const r of leitura.respostas) {
    // O `campo` só é aceito se for uma pendente, um corrigível declarado ou um
    // encerrado por não resposta (resposta tardia).
    const pendente = args.perguntas.find((p) => p.key === r.campo);
    const preenchido = args.preenchidos.find((p) => p.key === r.campo);
    const esgotado = (args.esgotados ?? []).find((p) => p.key === r.campo);
    const alvo = pendente ?? preenchido ?? esgotado;
    if (alvo === undefined) continue;
    if (vistas.has(r.campo)) continue; // um campo, uma resposta
    // O valor passa pela MESMA régua de tipo da captura determinística.
    const campoParaValidar = {
      key: alvo.key,
      label: alvo.label,
      type: alvo.type ?? ('text' as const),
      ...(alvo.options !== undefined ? { options: alvo.options } : {}),
    };
    if (!valorBateComTipo(campoParaValidar, r.valor)) continue;
    // E precisa ter LASTRO na mensagem (achado 4 da prova do #1130):
    if (
      !respostaTemLastro(campoParaValidar, r.valor, textoDoCliente, {
        perguntaAtual: pendente !== undefined && pendente.key === (args.perguntaAtual ?? null),
      })
    ) {
      continue;
    }
    vistas.add(r.campo);
    // CPF sai do validador só com os dígitos — o mesmo formato da captura.
    validas.push({ campo: r.campo, valor: campoParaValidar.type === 'cpf' ? r.valor.replace(/\D/g, '') : r.valor });
  }

  if (validas.length === 0) return { resultado: 'nao_respondeu' };
  return { resultado: 'respondeu', respostas: validas };
}
