
import type { ToolSet } from 'ai';

import { allowlistedFetch, buildAllowlist } from '../egress';
import { DEFAULT_SCHEMA_WITHOUT_DEFAULTS, schemaForProvider } from './stable-prefix';
import type { Logger } from '../../obs/logger';



const ANTHROPIC_API_VERSION = '2023-06-01';

export interface CountPrefixTokensInput {
  apiKey: string;

  model: string;
  system: string;
  tools?: ToolSet | undefined;

  baseUrl?: string | undefined;
  timeoutMs?: number | undefined;
  log?: Logger | undefined;

  esquemaSemPadrao?: boolean | undefined;
}

export interface CountPrefixTokensResult {

  prefixTokens: number;

  totalWithPrefix: number;

  baseline: number;
}

async function countTokens(
  input: CountPrefixTokensInput,
  body: Record<string, unknown>,
): Promise<number> {
  const base = input.baseUrl ?? 'https://api.anthropic.com';
  const res = await allowlistedFetch(
    `${base}/v1/messages/count_tokens`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': input.apiKey,
        'anthropic-version': ANTHROPIC_API_VERSION,
      },
      body: JSON.stringify({ model: input.model, ...body }),
      signal: AbortSignal.timeout(input.timeoutMs ?? 15_000),
    },
    { allowlist: buildAllowlist([base]), ...(input.log ? { log: input.log } : {}) },
  );
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 300);
    throw new Error(`count_tokens falhou (HTTP ${res.status}): ${detail}`);
  }
  const parsed = (await res.json()) as { input_tokens?: number };
  if (typeof parsed.input_tokens !== 'number') {
    throw new Error('count_tokens without input_tokens in the response — the API shape changed, revalidate');
  }
  return parsed.input_tokens;
}


async function toAnthropicTools(
  tools: ToolSet,
  withoutPattern: boolean,
): Promise<Array<Record<string, unknown>>> {
  const out: Array<Record<string, unknown>> = [];
  for (const name of Object.keys(tools).sort()) {
    const t = tools[name]!;
    out.push({
      name,
      ...(t.description !== undefined ? { description: t.description } : {}),
      input_schema: await schemaForProvider(t.inputSchema, { semPadrao: withoutPattern }),
    });
  }
  return out;
}

export async function countPrefixTokens(input: CountPrefixTokensInput): Promise<CountPrefixTokensResult> {
  const minimalMessage = { role: 'user', content: '.' };
  const baseline = await countTokens(input, { messages: [minimalMessage] });
  const totalWithPrefix = await countTokens(input, {
    system: input.system,
    ...(input.tools !== undefined && Object.keys(input.tools).length > 0
      ? {
          tools: await toAnthropicTools(
            input.tools,
            input.esquemaSemPadrao ?? DEFAULT_SCHEMA_WITHOUT_DEFAULTS,
          ),
        }
      : {}),
    messages: [minimalMessage],
  });
  return { prefixTokens: totalWithPrefix - baseline, totalWithPrefix, baseline };
}
