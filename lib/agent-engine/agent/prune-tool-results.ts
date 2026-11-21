/**
 * Pruning de tool results antigos (F3-10; blueprint achado 1.5 — o TERÇO que fecha a
 * tríade anti-context-rot: pruning + compaction (F3-07) + flush (F3-07)).
 */
import type { ModelMessage } from '../edge/llm/run-model-call';
import type { ToolResultPart } from 'ai';

import { CHARS_PER_TOKEN, countPayloadTokens } from '../edge/crm/get-lead-context';

/** Knobs do pruning (env PRUNE_TOOL_RESULTS_*; defaults conservadores no .env.example). */
export interface PruneToolResultsKnobs {
  /**
   * Janela de rodadas (turnos) de tool-result mantidas ÍNTEGRAS, contadas do fim. As
   * rodadas ANTERIORES a ela viram stub.
   */
  windowTurns: number;
  /**
   * Política: só poda o tool result cujo output serializado excede este nº de tokens
   * (heurística chars/3,5 do resto do harness). Resultados pequenos (ex.:
   */
  minResultTokens: number;
}

// Comprimentos do stub — cosméticos (não são knobs de anti-ban/ritmo/janela). O stub é
// curto e referenciável por construção; a informação completa está em lead_notes.
const STUB_ARGS_MAX_CHARS = 120;
const STUB_RESULT_MAX_CHARS = 160;

function truncateOneLine(s: string, max: number): string {
  const oneLine = s.replace(/\s+/g, ' ').trim();
  return oneLine.length <= max ? oneLine : `${oneLine.slice(0, max)}…`;
}

function toolResultText(output: ToolResultPart['output']): string {
  switch (output.type) {
    case 'text':
    case 'error-text':
      return output.value;
    case 'json':
    case 'error-json':
      return JSON.stringify(output.value);
    default:
      return JSON.stringify(output);
  }
}

function buildStub(toolName: string, args: unknown, resultText: string): string {
  const argsSummary = args === undefined ? '—' : truncateOneLine(JSON.stringify(args), STUB_ARGS_MAX_CHARS);
  return `[resultado podado — tool=${toolName} args=${argsSummary} → ${truncateOneLine(resultText, STUB_RESULT_MAX_CHARS)}]`;
}

/**
 * Poda tool results além da janela de N rodadas, trocando-os por stub. Função PURA e
 * determinística. Cada mensagem `role:'tool'` é uma rodada;
 */
export function pruneToolResults(messages: ModelMessage[], knobs: PruneToolResultsKnobs): ModelMessage[] {
  // toolCallId → args (dos tool-call parts das mensagens do assistant), p/ o resumo do stub.
  const argsById = new Map<string, unknown>();
  for (const m of messages) {
    if (m.role === 'assistant' && Array.isArray(m.content)) {
      for (const part of m.content) {
        if (part.type === 'tool-call') {
          argsById.set(part.toolCallId, part.input);
        }
      }
    }
  }

  const totalToolMsgs = messages.reduce((n, m) => (m.role === 'tool' ? n + 1 : n), 0);
  const firstKeptRound = totalToolMsgs - knobs.windowTurns; // rodadas com índice < isto são podadas
  let roundIndex = 0;

  return messages.map((m) => {
    if (m.role !== 'tool') {
      return m;
    }
    const thisRound = roundIndex;
    roundIndex += 1;
    if (thisRound >= firstKeptRound) {
      return m; // dentro da janela → íntegra (inclui a rodada corrente)
    }
    const content = m.content.map((part) => {
      if (part.type !== 'tool-result') {
        return part;
      }
      const resultText = toolResultText(part.output);
      if (countPayloadTokens(resultText) <= knobs.minResultTokens) {
        return part; // política: pequeno demais para valer o stub
      }
      return {
        ...part,
        output: { type: 'text' as const, value: buildStub(part.toolName, argsById.get(part.toolCallId), resultText) },
      };
    });
    return { ...m, content };
  });
}

/** Achata as partes de ferramenta da fita em TEXTO, para a chamada de fechamento (checkpoint). */
export function toolPartsAsText(messages: ModelMessage[], maxResultTokens?: number): ModelMessage[] {
  const resultById = new Map<string, string>();
  for (const m of messages) {
    if (m.role === 'system' || m.role === 'user' || typeof m.content === 'string') continue;
    for (const part of m.content) {
      if (part.type === 'tool-result') resultById.set(part.toolCallId, toolResultText(part.output));
    }
  }
  const capChars = maxResultTokens === undefined ? undefined : Math.floor(maxResultTokens * CHARS_PER_TOKEN);

  const out: ModelMessage[] = [];
  for (const m of messages) {
    if (m.role === 'tool') continue;
    if (m.role !== 'assistant' || !Array.isArray(m.content)) {
      out.push(m);
      continue;
    }
    const content = m.content.flatMap((part) => {
      if (part.type === 'tool-call') {
        const raw = resultById.get(part.toolCallId);
        const args = part.input === undefined ? '—' : truncateOneLine(JSON.stringify(part.input), STUB_ARGS_MAX_CHARS);
        const result = raw === undefined ? 'no result' : capChars === undefined ? raw : truncateOneLine(raw, capChars);
        return [{ type: 'text' as const, text: `[tool ${part.toolName} called with ${args} → ${result}]` }];
      }
      // Raciocínio sai: o bloco é assinado contra a conversa em que nasceu (system + tools + prefixo), e
      // reenviá-lo numa chamada sem `tools` faz a API recusar o pedido.
      if (part.type === 'reasoning' || part.type === 'reasoning-file') return [];
      if (part.type === 'tool-result' || part.type === 'tool-approval-request') return [];
      return [part];
    });
    if (content.length > 0) out.push({ ...m, content });
  }
  return out;
}
