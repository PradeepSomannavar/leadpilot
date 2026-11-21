/** Tabela de preços versionada (stack.md §2: usage × pricing.ts → llm_calls.cost_cents). */

import type { CacheTtl } from './stable-prefix';

interface Preco {
  input: number;
  output: number;
  cacheRead: number;
  /** 1.25× a entrada — TTL de 5 minutos. */
  cacheWrite5m?: number;
  /** 2× a entrada — TTL de 1 hora, a doutrina de caching (CLAUDE.md regra 15). */
  cacheWrite1h?: number;
  /** OpenAI: campos próprios, nunca inferidos do TTL Anthropic 5m/1h. */
  cacheWrite30m?: number;
  cacheWrite12h?: number;
}

/** USD por MILHÃO de tokens, por id EXATO de modelo (o sufixo de data é tolerado). */
const USD_PER_MTOK: Record<string, Preco> = {
  // Família 5.5, conferida em platform.claude.com/docs/en/about-claude/pricing em 11/10/2026.
  // Fora da tabela:
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite5m: 0.125, cacheWrite1h: 0.2 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite5m: 2.5, cacheWrite1h: 4 },
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite5m: 5, cacheWrite1h: 8 },
  'claude-sonnet-5': { input: 2, output: 10, cacheRead: 0.2, cacheWrite5m: 2.5, cacheWrite1h: 4 },
  'claude-sonnet-4-6': { input: 3, output: 15, cacheRead: 0.3, cacheWrite5m: 3.75, cacheWrite1h: 6 },
  'claude-sonnet-4-5': { input: 3, output: 15, cacheRead: 0.3, cacheWrite5m: 3.75, cacheWrite1h: 6 },
  'claude-sonnet-4': { input: 3, output: 15, cacheRead: 0.3, cacheWrite5m: 3.75, cacheWrite1h: 6 },
  'claude-haiku-4-5': { input: 1, output: 5, cacheRead: 0.1, cacheWrite5m: 1.25, cacheWrite1h: 2 },
  'claude-opus-5': { input: 5, output: 25, cacheRead: 0.5, cacheWrite5m: 6.25, cacheWrite1h: 10 },
  'claude-opus-4-8': { input: 5, output: 25, cacheRead: 0.5, cacheWrite5m: 6.25, cacheWrite1h: 10 },
  'claude-opus-4-7': { input: 5, output: 25, cacheRead: 0.5, cacheWrite5m: 6.25, cacheWrite1h: 10 },
  'claude-opus-4-6': { input: 5, output: 25, cacheRead: 0.5, cacheWrite5m: 6.25, cacheWrite1h: 10 },
  'claude-opus-4-5': { input: 5, output: 25, cacheRead: 0.5, cacheWrite5m: 6.25, cacheWrite1h: 10 },
  // Opus 4 e 4.1 são aposentados e custam 3× o Opus 4.5 — por isso id exato, e não
  // um prefixo `claude-opus-4` que engoliria toda a família.
  'claude-opus-4-1': { input: 15, output: 75, cacheRead: 1.5, cacheWrite5m: 18.75, cacheWrite1h: 30 },
  'claude-opus-4': { input: 15, output: 75, cacheRead: 1.5, cacheWrite5m: 18.75, cacheWrite1h: 30 },

  // OpenAI — gpt-4o, gpt-4o-mini e linhas 5.x e 6 do catálogo (issue #1478).
  'gpt-6-astra': { input: 10, output: 50, cacheRead: 1, cacheWrite5m: 12.5, cacheWrite1h: 12.5 },
  'gpt-6.1-sol': { input: 2, output: 10, cacheRead: 0.1, cacheWrite5m: 2.5, cacheWrite1h: 2.5 },
  'gpt-6.1-terra': { input: 1, output: 5, cacheRead: 0.05, cacheWrite30m: 1.25, cacheWrite12h: 2.5 },
  'gpt-6-luna': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite5m: 0.125, cacheWrite1h: 0.125 },
  'gpt-4o-mini': { input: 0.15, output: 0.6, cacheRead: 0.075, cacheWrite5m: 0.15, cacheWrite1h: 0.15 },
  'gpt-4o': { input: 2.5, output: 10, cacheRead: 1.25, cacheWrite5m: 2.5, cacheWrite1h: 2.5 },
  // Snapshot com preço PRÓPRIO: sem esta linha a tolerância ao sufixo de data o
  // cobraria como `gpt-4o` (armadilha 2 acima, com o sinal do defeito 1).
  'gpt-4o-2024-05-13': { input: 5, output: 15, cacheRead: 5, cacheWrite5m: 5, cacheWrite1h: 5 },
  'gpt-5.6-terra': { input: 2, output: 12, cacheRead: 0.2, cacheWrite5m: 2.5, cacheWrite1h: 2.5 },
  // Preço promocional, válido até pelo menos 21/11/2026; revisar depois.
  'gpt-5.6-sol': { input: 4, output: 20, cacheRead: 0.4, cacheWrite5m: 5, cacheWrite1h: 5 },
  'gpt-5.6-luna': { input: 0.2, output: 1.2, cacheRead: 0.02, cacheWrite5m: 0.25, cacheWrite1h: 0.25 },
  'gpt-5.5': { input: 5, output: 30, cacheRead: 0.5, cacheWrite5m: 5, cacheWrite1h: 5 },
  'gpt-5.5-pro': { input: 30, output: 180, cacheRead: 30, cacheWrite5m: 30, cacheWrite1h: 30 },
  'gpt-5.4': { input: 2.5, output: 15, cacheRead: 0.25, cacheWrite5m: 2.5, cacheWrite1h: 2.5 },
  'gpt-5.4-mini': { input: 0.75, output: 4.5, cacheRead: 0.075, cacheWrite5m: 0.75, cacheWrite1h: 0.75 },
  'gpt-5.4-nano': { input: 0.2, output: 1.25, cacheRead: 0.02, cacheWrite5m: 0.2, cacheWrite1h: 0.2 },
  'gpt-5.4-pro': { input: 30, output: 180, cacheRead: 30, cacheWrite5m: 30, cacheWrite1h: 30 },

  // Google — os seis Gemini do catálogo curado (migrations 0023 e 0101), com o
  // preço do `ai_pricing` em vigor (centavos/100).
  'gemini-3.8-flash': { input: 1.5, output: 7.5, cacheRead: 0.15, cacheWrite5m: 1.5, cacheWrite1h: 1.5 },
  'gemini-3.7-flash': { input: 1.5, output: 7.5, cacheRead: 0.15, cacheWrite5m: 1.5, cacheWrite1h: 1.5 },
  'gemini-3.6-flash': { input: 1.5, output: 7.5, cacheRead: 0.15, cacheWrite5m: 1.5, cacheWrite1h: 1.5 },
  // Gemini 4 Argon (migration 0703): tarifa Standard de 01/12/2026, lida em
  // 19/10/2026 em ai.google.dev/gemini-api/docs/pricing (entrada 4, saída 20 …
  'gemini-4-argon': { input: 4, output: 20, cacheRead: 0.2, cacheWrite5m: 4, cacheWrite1h: 4 },
  'gemini-3.1-flash-lite': { input: 0.25, output: 1.5, cacheRead: 0.025, cacheWrite5m: 0.25, cacheWrite1h: 0.25 },
  'gemini-3.5-flash': { input: 1.5, output: 9, cacheRead: 0.15, cacheWrite5m: 1.5, cacheWrite1h: 1.5 },
  // 3.5 Flash-Lite: tarifa Standard de ai.google.dev/gemini-api/docs/pricing
  // (06/10/2026). O armazenamento de cache ($1/MTok/h) não é por chamada.
  'gemini-3.5-flash-lite': { input: 0.3, output: 2.5, cacheRead: 0.03, cacheWrite5m: 0.3, cacheWrite1h: 0.3 },
  'gemini-3.1-pro-preview': { input: 2, output: 12, cacheRead: 0.2, cacheWrite5m: 2, cacheWrite1h: 2 },
  'gemini-2.5-pro': { input: 1.25, output: 10, cacheRead: 0.125, cacheWrite5m: 1.25, cacheWrite1h: 1.25 },
  'gemini-2.5-flash': { input: 0.3, output: 2.5, cacheRead: 0.03, cacheWrite5m: 0.3, cacheWrite1h: 0.3 },
  'gemini-2.5-flash-lite': { input: 0.1, output: 0.4, cacheRead: 0.01, cacheWrite5m: 0.1, cacheWrite1h: 0.1 },
  'gemini-2.0-flash': { input: 0.1, output: 0.4, cacheRead: 0.1, cacheWrite5m: 0.1, cacheWrite1h: 0.1 },

  // Jev (TypeSafe AI), a versão FIXADA em lib/ai/decisao/cliente.ts. Fonte:
  'jev-1.13.0': { input: 0.042, output: 0, cacheRead: 0.042, cacheWrite5m: 0.042, cacheWrite1h: 0.042 },
};

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /**
   * Quantos dos `cacheWriteTokens` foram gravados com TTL de 1 HORA; o resto foi
   * de 5 minutos.
   */
  cacheWrite1hTokens?: number;
  /** OpenAI: parcela explicitamente gravada por 12h; ausente = padrão 30m. */
  cacheWrite12hTokens?: number;
}

/** O preço de um id, tolerando o sufixo de data do vendor (`-20250805` ou `-2024-08-06`). */
const ATE_GEMINI_FLASH_36_38_MS = Date.parse('2027-01-01T00:00:00.000Z');

/** Leitura = 0.1× a entrada; gravação = entrada (sem efeito no cache implícito). */
const PROMO_GEMINI_FLASH_36_38: Preco = {
  input: 0.75,
  output: 3.75,
  cacheRead: 0.075,
  cacheWrite5m: 0.75,
  cacheWrite1h: 0.75,
};

/**
 * Ids cuja tabela (e `ai_pricing`, PK só em `model`) guarda a tarifa POSTERIOR
 * à promo. Gemini 3.6/3.7/3.8 Flash: "January 1, 2027". Gemini 4 Argon:
 */
const PROMOCOES: Record<string, { ateMs: number; preco: Preco }> = {
  'gemini-3.8-flash': { ateMs: ATE_GEMINI_FLASH_36_38_MS, preco: PROMO_GEMINI_FLASH_36_38 },
  'gemini-3.7-flash': { ateMs: ATE_GEMINI_FLASH_36_38_MS, preco: PROMO_GEMINI_FLASH_36_38 },
  'gemini-3.6-flash': { ateMs: ATE_GEMINI_FLASH_36_38_MS, preco: PROMO_GEMINI_FLASH_36_38 },
  'gemini-4-argon': {
    ateMs: Date.parse('2026-12-01T00:00:00.000Z'),
    preco: { input: 2, output: 10, cacheRead: 0.1, cacheWrite5m: 2, cacheWrite1h: 2 },
  },
};

function chaveDoModelo(model: string): string | undefined {
  // O OpenRouter devolve o id com o prefixo `provider/` (`anthropic/claude-…`);
  // a tabela é indexada sem ele.
  const semPrefixo = model.includes("/") ? model.slice(model.indexOf("/") + 1) : model;
  const comHifen = (id: string) => id.replace(/\./g, "-");
  const candidatos = [
    model,
    model.replace(/-\d{8}$/, ""),
    model.replace(/-\d{4}-\d{2}-\d{2}$/, ""),
    semPrefixo,
    semPrefixo.replace(/-\d{8}$/, ""),
    semPrefixo.replace(/-\d{4}-\d{2}-\d{2}$/, ""),
    comHifen(semPrefixo),
    comHifen(semPrefixo.replace(/-\d{8}$/, "")),
    comHifen(semPrefixo.replace(/-\d{4}-\d{2}-\d{2}$/, "")),
    comHifen(model),
  ];
  return candidatos.find((id) => USD_PER_MTOK[id] !== undefined);
}

export function precoDoModelo(model: string, em: Date = new Date()): Preco | undefined {
  const id = chaveDoModelo(model);
  if (id === undefined) return undefined;
  const promo = PROMOCOES[id];
  if (promo !== undefined && em.getTime() < promo.ateMs) return promo.preco;
  return USD_PER_MTOK[id];
}

/** O motor sabe cobrar este modelo — sem isso o custo sai null e o teto não o vê. */
export function temPrecoNoMotor(model: string): boolean {
  return precoDoModelo(model) !== undefined;
}

/**
 * Custo em CENTS (fracionário; coluna numeric) ou null se o modelo não tem preço
 * conhecido.
 */
export function costCents(
  model: string,
  usage: TokenUsage,
  cacheTtl: CacheTtl = '1h',
  em: Date = new Date(),
): number | null {
  const p = precoDoModelo(model, em);
  if (p === undefined) {
    return null;
  }
  const noCacheInput = Math.max(0, usage.inputTokens - usage.cacheReadTokens - usage.cacheWriteTokens);
  const longoTerra = chaveDoModelo(model) === 'gpt-6.1-terra' && usage.inputTokens > 272_000;
  const fatorEntrada = longoTerra ? 2 : 1;
  const fatorSaida = longoTerra ? 1.5 : 1;
  const usd =
    ((noCacheInput * p.input +
      usage.cacheReadTokens * p.cacheRead +
      custoDaGravacao(p, usage, cacheTtl)) * fatorEntrada +
      usage.outputTokens * p.output * fatorSaida) /
    1_000_000;
  return usd * 100;
}

// US$ por minuto, só modelos cobrados por DURAÇÃO e só da OpenAI. Fonte:
const USD_POR_MINUTO_DE_AUDIO: ReadonlyMap<string, number> = new Map([['whisper-1', 0.006]]);

/**
 * Custo em CENTS de uma transcrição cobrada por duração, ou null. Recebe `unknown` porque
 * o número vem do JSON da resposta:
 */
export function custoDeAudioCents(model: string, segundos: unknown): number | null {
  const usd = USD_POR_MINUTO_DE_AUDIO.get(model);
  if (usd === undefined || typeof segundos !== 'number' || !Number.isFinite(segundos) || segundos < 0) return null;
  return (segundos / 60) * usd * 100;
}

/** A gravação de cache em USD × milhão de tokens: dividida por TTL quando o provedor disse. */
function custoDaGravacao(p: Preco, usage: TokenUsage, cacheTtl: CacheTtl): number {
  if (p.cacheWrite30m !== undefined && p.cacheWrite12h !== undefined) {
    const longo = Math.min(Math.max(0, usage.cacheWrite12hTokens ?? 0), usage.cacheWriteTokens);
    return (usage.cacheWriteTokens - longo) * p.cacheWrite30m + longo * p.cacheWrite12h;
  }
  if (usage.cacheWrite1hTokens === undefined) {
    return usage.cacheWriteTokens * (cacheTtl === '5m' ? p.cacheWrite5m! : p.cacheWrite1h!);
  }
  const umaHora = Math.min(Math.max(0, usage.cacheWrite1hTokens), usage.cacheWriteTokens);
  return umaHora * p.cacheWrite1h! + (usage.cacheWriteTokens - umaHora) * p.cacheWrite5m!;
}

/**
 * Quantos tokens da gravação de cache foram de 1 hora, lidos do `usage` CRU do
 * provedor em cada passo da chamada (`step.usage.raw` no AI SDK).
 */
export function gravacaoDeUmaHora(
  usosCrus: ReadonlyArray<unknown>,
  totalGravado: number,
): number | undefined {
  let cincoMin = 0;
  let umaHora = 0;
  let viu = false;
  for (const cru of usosCrus) {
    const divisao = (cru as { cache_creation?: unknown } | null | undefined)?.cache_creation;
    if (!divisao || typeof divisao !== 'object') continue;
    const d = divisao as { ephemeral_5m_input_tokens?: unknown; ephemeral_1h_input_tokens?: unknown };
    const c = Number(d.ephemeral_5m_input_tokens ?? 0);
    const u = Number(d.ephemeral_1h_input_tokens ?? 0);
    if (!Number.isFinite(c) || !Number.isFinite(u)) continue;
    viu = true;
    cincoMin += Math.max(0, c);
    umaHora += Math.max(0, u);
  }
  if (!viu) return undefined;
  if (cincoMin + umaHora === 0) return 0;
  return Math.round((totalGravado * umaHora) / (cincoMin + umaHora));
}

/**
 * Custo dos ids de PROMOCOES pelo mesmo corte de `costCents`, ou null se o id
 * não é um deles.
 */
export function costCentsComVirada(
  model: string,
  usage: { inputTokens: number; outputTokens: number },
  em: Date = new Date(),
): number | null {
  const id = chaveDoModelo(model);
  if (id === undefined || PROMOCOES[id] === undefined) return null;
  return costCents(
    model,
    {
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    },
    '1h',
    em,
  );
}

/** SDK usage de UMA requisição. O total de um tool loop não determina a faixa. */
interface UsoDePassoTerra {
  inputTokens?: number;
  outputTokens?: number;
  inputTokenDetails?: { cacheReadTokens?: number; cacheWriteTokens?: number };
  raw?: unknown;
}

/**
 * OpenAI Responses usa implicit cache com TTL padrão 30m. O motor não solicita
 * 12h nem breakpoints OpenAI:
 */
export function custoTerraPorPassos(model: string, result: {
  usage: UsoDePassoTerra;
  steps?: ReadonlyArray<{ usage?: UsoDePassoTerra }>;
}): number | undefined {
  if (chaveDoModelo(model) !== 'gpt-6.1-terra') return undefined;
  const passos = result.steps?.length ? result.steps.map(s => s.usage) : [result.usage];
  return passos.reduce((total, u) => {
    const raw = u?.raw as { input_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number } } | undefined;
    return total + (costCents(model, {
      inputTokens: u?.inputTokens ?? 0,
      outputTokens: u?.outputTokens ?? 0,
      cacheReadTokens: raw?.input_tokens_details?.cached_tokens ?? u?.inputTokenDetails?.cacheReadTokens ?? 0,
      cacheWriteTokens: raw?.input_tokens_details?.cache_write_tokens ?? u?.inputTokenDetails?.cacheWriteTokens ?? 0,
    }) ?? 0);
  }, 0);
}

/**
 * O custo que a OpenRouter COBROU, em centavos, somado por passo — lido do corpo
 * cru de cada resposta (`step.response.body`, que o seam só pede na OpenRouter …
 */
export function custoInformadoPeloOpenRouter(result: {
  response?: { body?: unknown };
  steps?: ReadonlyArray<{ response?: { body?: unknown } }>;
}): number | undefined {
  const corpos = result.steps?.length ? result.steps.map((s) => s.response?.body) : [result.response?.body];
  let total = 0;
  for (const bruto of corpos) {
    const usage = (corpoComoObjeto(bruto) as { usage?: UsoDaOpenRouter | null } | undefined)?.usage;
    const cost = usage?.cost;
    // Custo negativo não é fatura: um número assim abateria o gasto do mês e
    // furaria o teto. Volta à tabela.
    if (typeof cost !== 'number' || !Number.isFinite(cost) || cost < 0) return undefined;
    const upBruto = usage?.cost_details?.upstream_inference_cost;
    const upValido = typeof upBruto === 'number' && Number.isFinite(upBruto) && upBruto >= 0;
    // BYOK sem upstream legível: o `cost` é só a taxa dela (0 dentro da franquia),
    // e gravá-lo sozinho seria a mesma porta do custo negativo. Volta à tabela.
    if (usage?.is_byok === true && !upValido) return undefined;
    const up = upValido ? upBruto : 0;
    total += usage?.is_byok === true ? cost + up : usage?.is_byok === false ? cost : Math.max(cost, up);
  }
  return total * 100;
}

/** Os campos de `usage` que a OpenRouter devolve e o custo lê — tudo `unknown` até conferir. */
interface UsoDaOpenRouter {
  cost?: unknown;
  is_byok?: unknown;
  cost_details?: { upstream_inference_cost?: unknown } | null;
}

/** O corpo cru do passo: objeto, ou texto JSON. Qualquer outra coisa não tem custo a ler. */
export function corpoComoObjeto(bruto: unknown): object | undefined {
  if (typeof bruto === 'string') {
    try {
      const json: unknown = JSON.parse(bruto);
      return json !== null && typeof json === 'object' ? json : undefined;
    } catch {
      // Texto que não é JSON não traz `usage.cost`: o custo volta à tabela.
      return undefined;
    }
  }
  return bruto !== null && typeof bruto === 'object' ? bruto : undefined;
}

/**
 * Síntese de voz (ElevenLabs) é cobrada por CARACTERE, não por token — unidade
 * diferente de tudo acima, por isso uma função própria em vez de forçar …
 */
const USD_POR_CREDITO_ELEVENLABS = 0.000165;

/** Custo em CENTS de sintetizar `caracteres` de texto em voz — nunca null: é a única tarifa que este arquivo conhece para voz hoje. */
export function custoDeVozCents(caracteres: number): number {
  return Math.max(0, caracteres) * USD_POR_CREDITO_ELEVENLABS * 100;
}
