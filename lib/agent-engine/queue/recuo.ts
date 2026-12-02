


const MAX_EXPONENT = 30;


const DEFAULT_JITTER_FRACTION = 0.2;

export interface RecuoDoPolling {

  passadasVazias: number;

  baseMs: number;

  tetoMs?: number | undefined;

  sortear?: (() => number) | undefined;

  fracaoDeJitter?: number | undefined;
}


export function proximoIntervaloOcioso(backoff: RecuoDoPolling): number {
  const base = backoff.baseMs;
  if (!Number.isFinite(base) || base <= 0) {
    throw new RangeError(`invalid polling floor: ${String(base)}`);
  }



  const passes = Number.isFinite(backoff.passadasVazias)
    ? Math.max(0, Math.trunc(backoff.passadasVazias))
    : 0;
  const factor = 2 ** Math.min(passes, MAX_EXPONENT);



  const rawCap = backoff.tetoMs;
  const cap =
    rawCap !== undefined && Number.isFinite(rawCap) && rawCap > 0
      ? Math.max(rawCap, base)
      : base;

  let wait = Math.min(base * factor, cap);

  if (backoff.sortear !== undefined) {
    const fraction = Number.isFinite(backoff.fracaoDeJitter ?? DEFAULT_JITTER_FRACTION)
      ? Math.max(0, Math.min(1, backoff.fracaoDeJitter ?? DEFAULT_JITTER_FRACTION))
      : DEFAULT_JITTER_FRACTION;
    const draw = Math.max(0, Math.min(1, backoff.sortear()));


    wait = wait * (1 + fraction * (2 * draw - 1));
  }

  return Math.round(Math.min(cap, Math.max(base, wait)));
}


export type Avisar = (message: string) => void;


function positiveIntegerFromEnv(raw: string | undefined): number | null | undefined {
  if (raw === undefined) return undefined;
  const text = raw.trim();
  if (text === "") return undefined;
  if (!/^\d+$/.test(text)) return null;
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value <= 0) return null;
  return value;
}

function cite(raw: string | undefined): string {

  const text = (raw ?? "").trim().slice(0, 40);
  return JSON.stringify(text);
}


export function tetoDoRecuoDoEnv(
  raw: string | undefined,
  options: { nome: string; avisar: Avisar },
): number | undefined {
  const value = positiveIntegerFromEnv(raw);
  if (value === undefined) return undefined;
  if (value === null) {
    options.avisar(
      `[env] invalid ${options.nome} (${cite(raw)}) — the empty-queue polling backoff stays OFF and the pace follows QUEUE_POLL_INTERVAL_MS. Fix it in .env if you wanted to space out the queries.`,
    );
    return undefined;
  }
  return value;
}


export function intervaloDoPollingDoEnv(
  raw: string | undefined,
  options: { nome: string; padraoMs: number; avisar: Avisar },
): number {
  const value = positiveIntegerFromEnv(raw);
  if (value === undefined) return options.padraoMs;
  if (value === null) {
    options.avisar(
      `[env] invalid ${options.nome} (${cite(raw)}) — using the default ${options.padraoMs} ms.`,
    );
    return options.padraoMs;
  }
  return value;
}
