

import type { CacheTtl } from './stable-prefix';

interface Price {
  input: number;
  output: number;
  cacheRead: number;

  cacheWrite5m?: number;

  cacheWrite1h?: number;

  cacheWrite30m?: number;
  cacheWrite12h?: number;
}


const USD_PER_MTOK: Record<string, Price> = {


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


  'claude-opus-4-1': { input: 15, output: 75, cacheRead: 1.5, cacheWrite5m: 18.75, cacheWrite1h: 30 },
  'claude-opus-4': { input: 15, output: 75, cacheRead: 1.5, cacheWrite5m: 18.75, cacheWrite1h: 30 },


  'gpt-6-astra': { input: 10, output: 50, cacheRead: 1, cacheWrite5m: 12.5, cacheWrite1h: 12.5 },
  'gpt-6.1-sol': { input: 2, output: 10, cacheRead: 0.1, cacheWrite5m: 2.5, cacheWrite1h: 2.5 },
  'gpt-6.1-terra': { input: 1, output: 5, cacheRead: 0.05, cacheWrite30m: 1.25, cacheWrite12h: 2.5 },
  'gpt-6-luna': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite5m: 0.125, cacheWrite1h: 0.125 },
  'gpt-4o-mini': { input: 0.15, output: 0.6, cacheRead: 0.075, cacheWrite5m: 0.15, cacheWrite1h: 0.15 },
  'gpt-4o': { input: 2.5, output: 10, cacheRead: 1.25, cacheWrite5m: 2.5, cacheWrite1h: 2.5 },


  'gpt-4o-2024-05-13': { input: 5, output: 15, cacheRead: 5, cacheWrite5m: 5, cacheWrite1h: 5 },
  'gpt-5.6-terra': { input: 2, output: 12, cacheRead: 0.2, cacheWrite5m: 2.5, cacheWrite1h: 2.5 },

  'gpt-5.6-sol': { input: 4, output: 20, cacheRead: 0.4, cacheWrite5m: 5, cacheWrite1h: 5 },
  'gpt-5.6-luna': { input: 0.2, output: 1.2, cacheRead: 0.02, cacheWrite5m: 0.25, cacheWrite1h: 0.25 },
  'gpt-5.5': { input: 5, output: 30, cacheRead: 0.5, cacheWrite5m: 5, cacheWrite1h: 5 },
  'gpt-5.5-pro': { input: 30, output: 180, cacheRead: 30, cacheWrite5m: 30, cacheWrite1h: 30 },
  'gpt-5.4': { input: 2.5, output: 15, cacheRead: 0.25, cacheWrite5m: 2.5, cacheWrite1h: 2.5 },
  'gpt-5.4-mini': { input: 0.75, output: 4.5, cacheRead: 0.075, cacheWrite5m: 0.75, cacheWrite1h: 0.75 },
  'gpt-5.4-nano': { input: 0.2, output: 1.25, cacheRead: 0.02, cacheWrite5m: 0.2, cacheWrite1h: 0.2 },
  'gpt-5.4-pro': { input: 30, output: 180, cacheRead: 30, cacheWrite5m: 30, cacheWrite1h: 30 },



  'gemini-3.8-flash': { input: 1.5, output: 7.5, cacheRead: 0.15, cacheWrite5m: 1.5, cacheWrite1h: 1.5 },
  'gemini-3.7-flash': { input: 1.5, output: 7.5, cacheRead: 0.15, cacheWrite5m: 1.5, cacheWrite1h: 1.5 },
  'gemini-3.6-flash': { input: 1.5, output: 7.5, cacheRead: 0.15, cacheWrite5m: 1.5, cacheWrite1h: 1.5 },


  'gemini-4-argon': { input: 4, output: 20, cacheRead: 0.2, cacheWrite5m: 4, cacheWrite1h: 4 },
  'gemini-3.1-flash-lite': { input: 0.25, output: 1.5, cacheRead: 0.025, cacheWrite5m: 0.25, cacheWrite1h: 0.25 },
  'gemini-3.5-flash': { input: 1.5, output: 9, cacheRead: 0.15, cacheWrite5m: 1.5, cacheWrite1h: 1.5 },


  'gemini-3.5-flash-lite': { input: 0.3, output: 2.5, cacheRead: 0.03, cacheWrite5m: 0.3, cacheWrite1h: 0.3 },
  'gemini-3.1-pro-preview': { input: 2, output: 12, cacheRead: 0.2, cacheWrite5m: 2, cacheWrite1h: 2 },
  'gemini-2.5-pro': { input: 1.25, output: 10, cacheRead: 0.125, cacheWrite5m: 1.25, cacheWrite1h: 1.25 },
  'gemini-2.5-flash': { input: 0.3, output: 2.5, cacheRead: 0.03, cacheWrite5m: 0.3, cacheWrite1h: 0.3 },
  'gemini-2.5-flash-lite': { input: 0.1, output: 0.4, cacheRead: 0.01, cacheWrite5m: 0.1, cacheWrite1h: 0.1 },
  'gemini-2.0-flash': { input: 0.1, output: 0.4, cacheRead: 0.1, cacheWrite5m: 0.1, cacheWrite1h: 0.1 },


  'jev-1.13.0': { input: 0.042, output: 0, cacheRead: 0.042, cacheWrite5m: 0.042, cacheWrite1h: 0.042 },
};

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;

  cacheWrite1hTokens?: number;

  cacheWrite12hTokens?: number;
}


const GEMINI_FLASH_36_38_UNTIL_MS = Date.parse('2027-01-01T00:00:00.000Z');


const PROMO_GEMINI_FLASH_36_38: Price = {
  input: 0.75,
  output: 3.75,
  cacheRead: 0.075,
  cacheWrite5m: 0.75,
  cacheWrite1h: 0.75,
};


const PROMOTIONS: Record<string, { ateMs: number; preco: Price }> = {
  'gemini-3.8-flash': { ateMs: GEMINI_FLASH_36_38_UNTIL_MS, preco: PROMO_GEMINI_FLASH_36_38 },
  'gemini-3.7-flash': { ateMs: GEMINI_FLASH_36_38_UNTIL_MS, preco: PROMO_GEMINI_FLASH_36_38 },
  'gemini-3.6-flash': { ateMs: GEMINI_FLASH_36_38_UNTIL_MS, preco: PROMO_GEMINI_FLASH_36_38 },
  'gemini-4-argon': {
    ateMs: Date.parse('2026-12-01T00:00:00.000Z'),
    preco: { input: 2, output: 10, cacheRead: 0.1, cacheWrite5m: 2, cacheWrite1h: 2 },
  },
};

function modelKey(model: string): string | undefined {


  const withoutPrefix = model.includes("/") ? model.slice(model.indexOf("/") + 1) : model;
  const withHyphen = (id: string) => id.replace(/\./g, "-");
  const candidateItems = [
    model,
    model.replace(/-\d{8}$/, ""),
    model.replace(/-\d{4}-\d{2}-\d{2}$/, ""),
    withoutPrefix,
    withoutPrefix.replace(/-\d{8}$/, ""),
    withoutPrefix.replace(/-\d{4}-\d{2}-\d{2}$/, ""),
    withHyphen(withoutPrefix),
    withHyphen(withoutPrefix.replace(/-\d{8}$/, "")),
    withHyphen(withoutPrefix.replace(/-\d{4}-\d{2}-\d{2}$/, "")),
    withHyphen(model),
  ];
  return candidateItems.find((id) => USD_PER_MTOK[id] !== undefined);
}

export function precoDoModelo(model: string, inValue: Date = new Date()): Price | undefined {
  const id = modelKey(model);
  if (id === undefined) return undefined;
  const promo = PROMOTIONS[id];
  if (promo !== undefined && inValue.getTime() < promo.ateMs) return promo.preco;
  return USD_PER_MTOK[id];
}


export function temPrecoNoMotor(model: string): boolean {
  return precoDoModelo(model) !== undefined;
}


export function costCents(
  model: string,
  usage: TokenUsage,
  cacheTtl: CacheTtl = '1h',
  inValue: Date = new Date(),
): number | null {
  const p = precoDoModelo(model, inValue);
  if (p === undefined) {
    return null;
  }
  const noCacheInput = Math.max(0, usage.inputTokens - usage.cacheReadTokens - usage.cacheWriteTokens);
  const longTerra = modelKey(model) === 'gpt-6.1-terra' && usage.inputTokens > 272_000;
  const inputFactor = longTerra ? 2 : 1;
  const outputFactor = longTerra ? 1.5 : 1;
  const usd =
    ((noCacheInput * p.input +
      usage.cacheReadTokens * p.cacheRead +
      writeCost(p, usage, cacheTtl)) * inputFactor +
      usage.outputTokens * p.output * outputFactor) /
    1_000_000;
  return usd * 100;
}


const USD_PER_AUDIO_MINUTE: ReadonlyMap<string, number> = new Map([['whisper-1', 0.006]]);


export function custoDeAudioCents(model: string, seconds: unknown): number | null {
  const usd = USD_PER_AUDIO_MINUTE.get(model);
  if (usd === undefined || typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return null;
  return (seconds / 60) * usd * 100;
}


function writeCost(p: Price, usage: TokenUsage, cacheTtl: CacheTtl): number {
  if (p.cacheWrite30m !== undefined && p.cacheWrite12h !== undefined) {
    const long = Math.min(Math.max(0, usage.cacheWrite12hTokens ?? 0), usage.cacheWriteTokens);
    return (usage.cacheWriteTokens - long) * p.cacheWrite30m + long * p.cacheWrite12h;
  }
  if (usage.cacheWrite1hTokens === undefined) {
    return usage.cacheWriteTokens * (cacheTtl === '5m' ? p.cacheWrite5m! : p.cacheWrite1h!);
  }
  const oneHour = Math.min(Math.max(0, usage.cacheWrite1hTokens), usage.cacheWriteTokens);
  return oneHour * p.cacheWrite1h! + (usage.cacheWriteTokens - oneHour) * p.cacheWrite5m!;
}


export function gravacaoDeUmaHora(
  rawUsages: ReadonlyArray<unknown>,
  totalWritten: number,
): number | undefined {
  let fiveMin = 0;
  let oneHour = 0;
  let saw = false;
  for (const raw of rawUsages) {
    const split = (raw as { cache_creation?: unknown } | null | undefined)?.cache_creation;
    if (!split || typeof split !== 'object') continue;
    const d = split as { ephemeral_5m_input_tokens?: unknown; ephemeral_1h_input_tokens?: unknown };
    const c = Number(d.ephemeral_5m_input_tokens ?? 0);
    const u = Number(d.ephemeral_1h_input_tokens ?? 0);
    if (!Number.isFinite(c) || !Number.isFinite(u)) continue;
    saw = true;
    fiveMin += Math.max(0, c);
    oneHour += Math.max(0, u);
  }
  if (!saw) return undefined;
  if (fiveMin + oneHour === 0) return 0;
  return Math.round((totalWritten * oneHour) / (fiveMin + oneHour));
}


export function costCentsComVirada(
  model: string,
  usage: { inputTokens: number; outputTokens: number },
  inValue: Date = new Date(),
): number | null {
  const id = modelKey(model);
  if (id === undefined || PROMOTIONS[id] === undefined) return null;
  return costCents(
    model,
    {
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    },
    '1h',
    inValue,
  );
}


interface TerraStepUsage {
  inputTokens?: number;
  outputTokens?: number;
  inputTokenDetails?: { cacheReadTokens?: number; cacheWriteTokens?: number };
  raw?: unknown;
}


export function custoTerraPorPassos(model: string, result: {
  usage: TerraStepUsage;
  steps?: ReadonlyArray<{ usage?: TerraStepUsage }>;
}): number | undefined {
  if (modelKey(model) !== 'gpt-6.1-terra') return undefined;
  const steps = result.steps?.length ? result.steps.map(s => s.usage) : [result.usage];
  return steps.reduce((total, u) => {
    const raw = u?.raw as { input_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number } } | undefined;
    return total + (costCents(model, {
      inputTokens: u?.inputTokens ?? 0,
      outputTokens: u?.outputTokens ?? 0,
      cacheReadTokens: raw?.input_tokens_details?.cached_tokens ?? u?.inputTokenDetails?.cacheReadTokens ?? 0,
      cacheWriteTokens: raw?.input_tokens_details?.cache_write_tokens ?? u?.inputTokenDetails?.cacheWriteTokens ?? 0,
    }) ?? 0);
  }, 0);
}


export function custoInformadoPeloOpenRouter(result: {
  response?: { body?: unknown };
  steps?: ReadonlyArray<{ response?: { body?: unknown } }>;
}): number | undefined {
  const bodies = result.steps?.length ? result.steps.map((s) => s.response?.body) : [result.response?.body];
  let total = 0;
  for (const raw of bodies) {
    const usage = (corpoComoObjeto(raw) as { usage?: OpenRouterUsage | null } | undefined)?.usage;
    const cost = usage?.cost;


    if (typeof cost !== 'number' || !Number.isFinite(cost) || cost < 0) return undefined;
    const rawUp = usage?.cost_details?.upstream_inference_cost;
    const validUp = typeof rawUp === 'number' && Number.isFinite(rawUp) && rawUp >= 0;


    if (usage?.is_byok === true && !validUp) return undefined;
    const up = validUp ? rawUp : 0;
    total += usage?.is_byok === true ? cost + up : usage?.is_byok === false ? cost : Math.max(cost, up);
  }
  return total * 100;
}


interface OpenRouterUsage {
  cost?: unknown;
  is_byok?: unknown;
  cost_details?: { upstream_inference_cost?: unknown } | null;
}


export function corpoComoObjeto(raw: unknown): object | undefined {
  if (typeof raw === 'string') {
    try {
      const json: unknown = JSON.parse(raw);
      return json !== null && typeof json === 'object' ? json : undefined;
    } catch {

      return undefined;
    }
  }
  return raw !== null && typeof raw === 'object' ? raw : undefined;
}


const USD_PER_ELEVENLABS_CREDIT = 0.000165;


export function custoDeVozCents(characters: number): number {
  return Math.max(0, characters) * USD_PER_ELEVENLABS_CREDIT * 100;
}
