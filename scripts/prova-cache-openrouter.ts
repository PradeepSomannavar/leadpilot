



import { randomUUID } from 'node:crypto';

import { createOpenAI } from '@ai-sdk/openai';
import { APICallError, generateText } from 'ai';

import { withAnthropicCachingOnOpenRouter } from '@/lib/agent-engine/edge/llm/cache-da-openrouter';
import { buildStablePrefix } from '@/lib/agent-engine/edge/llm/stable-prefix';


const OPENROUTER_OFFICIAL = 'https://openrouter.ai/api/v1';
const MODELS_DEFAULT = 'anthropic/claude-haiku-4.5,anthropic/claude-sonnet-5';

export interface EndpointDoModelo {
  tag: string;
  providerName: string;

  precoDeEntrada: number;
}

export interface ResultadoDaChamada {
  status: number;
  provider?: string;
  promptTokens?: number;
  cachedTokens?: number;
  cacheWriteTokens?: number;
  cost?: number;
  isByok: 'ausente' | boolean;
  costDetails?: unknown;
  erro?: string;
}

export interface LinhaDaProva {
  modelo: string;
  tag: string;

  tagUsada: string;
  chamadas: ResultadoDaChamada[];
  razaoDeCusto?: number;
  passou: boolean;
  motivos: string[];
}


export function fixarEndpoint(inner: typeof fetch, tag: string): typeof fetch {
  return (input, init) => {
    const json = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return inner(input, {
      ...init,
      body: JSON.stringify({ ...json, provider: { only: [tag], allow_fallbacks: false } }),
    });
  };
}

export async function listarEndpoints(f: typeof fetch, modelLocal: string): Promise<EndpointDoModelo[]> {
  const res = await f(`${OPENROUTER_OFFICIAL}/models/${modelLocal}/endpoints`);
  if (!res.ok) throw new Error(`listagem de endpoints de ${modelLocal}: HTTP ${res.status}`);
  const json = (await res.json()) as {
    data?: { endpoints?: Array<{ tag?: string; provider_name?: string; pricing?: { prompt?: string } }> };
  };
  return (json.data?.endpoints ?? [])
    .filter((e): e is { tag: string; provider_name?: string; pricing?: { prompt?: string } } => typeof e.tag === 'string')
    .map((e) => ({ tag: e.tag, providerName: e.provider_name ?? '', precoDeEntrada: Number(e.pricing?.prompt ?? NaN) }));
}





export function prefixoDaProva(salt: string): string {
  const block =
    'Você é o assistente de vendas da organização da prova de cache. Responda em português do Brasil, ' +
    'com no máximo duas frases. Nunca prometa prazo, desconto ou condição fora do catálogo. Catálogo: ' +
    'parafuso M3 (R$ 1), porca M3 (R$ 0,50), arruela lisa (R$ 0,25).';
  return [`[prova ${salt}]`, ...Array.from({ length: 80 }, (_, i) => `[secao ${i + 1}] ${block}`)].join('\n');
}

async function oneCall(f: typeof fetch, key: string, modelLocal2: string, system: string): Promise<ResultadoDaChamada> {
  const prefix = buildStablePrefix({ system, cacheTtl: '1h' });
  try {
    const r = await generateText({
      model: createOpenAI({ apiKey: key, baseURL: OPENROUTER_OFFICIAL, fetch: f }).chat(modelLocal2),
      system: prefix.system,
      prompt: 'diga ok',
      maxOutputTokens: 5,
      maxRetries: 0,
      include: { responseBody: true },
    });
    const bodyLocal = r.response.body as {
      provider?: string;
      usage?: {
        prompt_tokens?: number;
        prompt_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number };
        cost?: number;
        is_byok?: boolean;
        cost_details?: unknown;
      };
    };
    const u = bodyLocal.usage;
    return {
      status: 200,
      ...(bodyLocal.provider !== undefined ? { provider: bodyLocal.provider } : {}),
      ...(u?.prompt_tokens !== undefined ? { promptTokens: u.prompt_tokens } : {}),
      ...(u?.prompt_tokens_details?.cached_tokens !== undefined ? { cachedTokens: u.prompt_tokens_details.cached_tokens } : {}),
      ...(u?.prompt_tokens_details?.cache_write_tokens !== undefined
        ? { cacheWriteTokens: u.prompt_tokens_details.cache_write_tokens }
        : {}),
      ...(u?.cost !== undefined ? { cost: u.cost } : {}),
      isByok: typeof u?.is_byok === 'boolean' ? u.is_byok : 'ausente',
      ...(u?.cost_details !== undefined ? { costDetails: u.cost_details } : {}),
    };
  } catch (errorLocal) {

    return {
      status: APICallError.isInstance(errorLocal) ? (errorLocal.statusCode ?? 0) : 0,
      isByok: 'ausente',
      erro: errorLocal instanceof Error ? errorLocal.message : String(errorLocal),
    };
  }
}

export async function provarTag(opts: {
  fetch: typeof fetch;
  chave: string;
  modelo: string;
  endpoint: EndpointDoModelo;
  salt: string;
}): Promise<LinhaDaProva> {
  const system = prefixoDaProva(`${opts.salt}|${opts.endpoint.tag}`);
  const tryValue = async (tag: string): Promise<ResultadoDaChamada[]> => {

    const f = withAnthropicCachingOnOpenRouter(fixarEndpoint(opts.fetch, tag), {
      ttl: '1h',
      cauda: true,
      sessao: randomUUID().replace(/-/g, ''),
    });
    const first = await oneCall(f, opts.chave, opts.modelo, system);
    if (first.status !== 200) return [first];
    return [first, await oneCall(f, opts.chave, opts.modelo, system)];
  };

  let tagUsed = opts.endpoint.tag;
  let calls = await tryValue(tagUsed);
  const reasons: string[] = [];
  // O `only` pode não aceitar a tag com região (`amazon-bedrock/us`): repete pela família.
  if (calls[0]?.status === 404 && tagUsed.includes('/')) {
    reasons.push(`tag ${tagUsed} recusada pelo only (404); repetida como ${tagUsed.split('/')[0]}`);
    tagUsed = tagUsed.split('/')[0]!;
    calls = await tryValue(tagUsed);
  }

  const [c1, c2] = calls;
  for (const [i, c] of calls.entries()) {
    if (c.status !== 200) reasons.push(`chamada ${i + 1}: HTTP ${c.status} ${c.erro ?? ''}`.trim());
  }
  if (c1?.status === 200 && !((c1.cacheWriteTokens ?? 0) > 0)) reasons.push('chamada 1 não gravou cache');
  if (c2?.status === 200 && !((c2.cachedTokens ?? 0) > 0)) reasons.push('chamada 2 não leu cache');
  if (c1?.provider !== undefined && opts.endpoint.providerName && c1.provider !== opts.endpoint.providerName) {
    reasons.push(`atendeu ${c1.provider}, pedido ${opts.endpoint.providerName}`);
  }
  const reasonOfCost =
    c1?.cost !== undefined && c1.promptTokens && Number.isFinite(opts.endpoint.precoDeEntrada)
      ? c1.cost / (c1.promptTokens * opts.endpoint.precoDeEntrada)
      : undefined;
  return {
    modelo: opts.modelo,
    tag: opts.endpoint.tag,
    tagUsada: tagUsed,
    chamadas: calls,
    ...(reasonOfCost !== undefined ? { razaoDeCusto: reasonOfCost } : {}),
    passou: calls.length === 2 && calls.every((c) => c.status === 200) &&
      (c1?.cacheWriteTokens ?? 0) > 0 && (c2?.cachedTokens ?? 0) > 0,
    motivos: reasons,
  };
}

export function linhaLegivel(l: LinhaDaProva): string {
  const c = (r: ResultadoDaChamada | undefined) =>
    r === undefined
      ? '—'
      : `HTTP ${r.status} provider=${r.provider ?? '?'} prompt=${r.promptTokens ?? '?'} ` +
        `lido=${r.cachedTokens ?? '?'} gravado=${r.cacheWriteTokens ?? '?'} cost=${r.cost ?? '?'} ` +
        `is_byok=${String(r.isByok)} cost_details=${JSON.stringify(r.costDetails ?? null)}`;
  const reason =
    l.razaoDeCusto === undefined
      ? 'razão=?'
      : `razão=${l.razaoDeCusto.toFixed(2)} (${l.razaoDeCusto >= 1.6 ? '1 h honrado' : l.razaoDeCusto >= 1.1 ? 'gravou a 5 min?' : 'sem gravação?'})`;
  return [
    `${l.passou ? '✓' : '✗'} ${l.modelo} @ ${l.tag}${l.tagUsada !== l.tag ? ` (pedida como ${l.tagUsada})` : ''} — ${reason}`,
    `    1ª: ${c(l.chamadas[0])}`,
    `    2ª: ${c(l.chamadas[1])}`,
    ...l.motivos.map((m) => `    · ${m}`),
  ].join('\n');
}

export async function rodarProva(opts: {
  fetch: typeof fetch;
  chave: string;
  modelos: string[];
  salt: string;
  escrever: (row: string) => void;
}): Promise<{ linhas: LinhaDaProva[]; aprovada: boolean }> {
  const rows: LinhaDaProva[] = [];
  for (const modelLocal3 of opts.modelos) {
    const endpoints = await listarEndpoints(opts.fetch, modelLocal3);
    opts.escrever(`→ ${modelLocal3}: ${endpoints.length} provedores de origem (${endpoints.map((e) => e.tag).join(', ')})`);
    if (endpoints.length === 0) throw new Error(`${modelLocal3}: a OpenRouter não listou nenhum endpoint`);
    for (const endpoint of endpoints) {
      const rowLocal = await provarTag({ fetch: opts.fetch, chave: opts.chave, modelo: modelLocal3, endpoint, salt: opts.salt });
      // 402 é a CONTA sem saldo, não o provedor recusando o cache: contá-lo como
      // tag reprovada daria "PROVA REPROVADA" e culparia o cache_control.
      if (rowLocal.chamadas.some((c) => c.status === 402)) {
        throw new Error(`${modelLocal3} @ ${endpoint.tag}: HTTP 402, a conta da OpenRouter está sem saldo — a prova parou SEM veredito`);
      }
      rows.push(rowLocal);
      opts.escrever(linhaLegivel(rowLocal));
    }
  }
  const approved = rows.length > 0 && rows.every((l) => l.passou);
  opts.escrever(
    approved
      ? `PROVA APROVADA — ${rows.length} tags, zero recusa: OPENROUTER_PROMPT_CACHE pode virar on por padrão.`
      : `PROVA REPROVADA — ${rows.filter((l) => !l.passou).length} de ${rows.length} tags falharam: o padrão fica off.`,
  );
  return { linhas: rows, aprovada: approved };
}

async function main(): Promise<void> {
  const keyLocal = process.env.OPENROUTER_API_KEY?.trim();
  if (!keyLocal) {
    console.error('✗ OPENROUTER_API_KEY ausente — a prova exige a chave real');
    process.exit(1);
  }
  const models = (process.env.PROVA_MODELOS?.trim() || MODELS_DEFAULT)
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);
  const { aprovada: approvedLocal } = await rodarProva({
    fetch,
    chave: keyLocal,
    modelos: models,
    salt: `prova-${Date.now()}`,
    escrever: (rowLocal2) => console.info(rowLocal2),
  });
  process.exit(approvedLocal ? 0 : 1);
}

if (require.main === module) {
  main().catch((errorLocal2) => {
    console.error('✗ PROVA (exceção):', errorLocal2);
    process.exit(1);
  });
}
