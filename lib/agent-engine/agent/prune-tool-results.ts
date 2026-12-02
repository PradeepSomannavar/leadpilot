
import type { ModelMessage } from '../edge/llm/run-model-call';
import type { ToolResultPart } from 'ai';

import { CHARS_PER_TOKEN, countPayloadTokens } from '../edge/crm/get-lead-context';


export interface PruneToolResultsKnobs {

  windowTurns: number;

  minResultTokens: number;
}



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


export function pruneToolResults(messages: ModelMessage[], knobs: PruneToolResultsKnobs): ModelMessage[] {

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
  const firstKeptRound = totalToolMsgs - knobs.windowTurns;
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


      if (part.type === 'reasoning' || part.type === 'reasoning-file') return [];
      if (part.type === 'tool-result' || part.type === 'tool-approval-request') return [];
      return [part];
    });
    if (content.length > 0) out.push({ ...m, content });
  }
  return out;
}
