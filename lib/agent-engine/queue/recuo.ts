/**
 * O RECUO DO POLLING DA FILA VAZIA (#3878, sugestão 1) — a conta, separada do
 * laço e do env para poder ser PROVADA com números.
 */

/** Teto do expoente: `2 ** 31` já é Infinity no float64 muito antes de 30. */
const EXPOENTE_MAXIMO = 30;

/** Fração do jitter em torno da espera calculada (±20%). */
const FRACAO_DE_JITTER_PADRAO = 0.2;

export interface RecuoDoPolling {
  /** Quantas passadas SEGUIDAS voltaram com a fila vazia. 0 = a primeira. */
  passadasVazias: number;
  /** Piso da espera — `QUEUE_POLL_INTERVAL_MS`. Tem de ser > 0. */
  baseMs: number;
  /**
   * Teto do recuo — `QUEUE_IDLE_MAX_INTERVAL_MS`. Ausente/0/negativo = recuo
   * DESLIGADO:
   */
  tetoMs?: number | undefined;
  /** Sorteio em [0, 1); ausente = sem jitter. Injetável para o teste. */
  sortear?: (() => number) | undefined;
  /** Amplitude do jitter (default 0,2 = ±20%). Só vale com `sortear`. */
  fracaoDeJitter?: number | undefined;
}

/** O próximo intervalo ocioso, em ms inteiros. */
export function proximoIntervaloOcioso(recuo: RecuoDoPolling): number {
  const base = recuo.baseMs;
  if (!Number.isFinite(base) || base <= 0) {
    throw new RangeError(`invalid polling floor: ${String(base)}`);
  }

  // Passada contada errada (NaN) é tratada como a primeira, não como "ocioso
  // eterno": errar para o ritmo curto custa consulta;
  const passadas = Number.isFinite(recuo.passadasVazias)
    ? Math.max(0, Math.trunc(recuo.passadasVazias))
    : 0;
  const fator = 2 ** Math.min(passadas, EXPOENTE_MAXIMO);

  // Teto ausente/inválido = DESLIGADO (piso fixo, comportamento de hoje). Teto
  // abaixo do piso não encolhe o piso.
  const tetoBruto = recuo.tetoMs;
  const teto =
    tetoBruto !== undefined && Number.isFinite(tetoBruto) && tetoBruto > 0
      ? Math.max(tetoBruto, base)
      : base;

  let espera = Math.min(base * fator, teto);

  if (recuo.sortear !== undefined) {
    const fracao = Number.isFinite(recuo.fracaoDeJitter ?? FRACAO_DE_JITTER_PADRAO)
      ? Math.max(0, Math.min(1, recuo.fracaoDeJitter ?? FRACAO_DE_JITTER_PADRAO))
      : FRACAO_DE_JITTER_PADRAO;
    const sorteio = Math.max(0, Math.min(1, recuo.sortear()));
    // ±fracao em torno da espera; o grampeamento DEPOIS do sorteio é o que
    // garante o contrato "jitter não fura o teto".
    espera = espera * (1 + fracao * (2 * sorteio - 1));
  }

  return Math.round(Math.min(teto, Math.max(base, espera)));
}

/** Assinatura de aviso — o worker passa `console.warn`, o teste um espião. */
export type Avisar = (mensagem: string) => void;

/** Lê um ms inteiro positivo de um valor CRU do env. */
function inteiroPositivoDoEnv(bruto: string | undefined): number | null | undefined {
  if (bruto === undefined) return undefined;
  const texto = bruto.trim();
  if (texto === "") return undefined;
  if (!/^\d+$/.test(texto)) return null;
  const valor = Number(texto);
  if (!Number.isSafeInteger(valor) || valor <= 0) return null;
  return valor;
}

function citar(bruto: string | undefined): string {
  // Só para a mensagem: um valor absurdo não pode virar log gigante.
  const texto = (bruto ?? "").trim().slice(0, 40);
  return JSON.stringify(texto);
}

/** Teto do recuo a partir do env (`QUEUE_IDLE_MAX_INTERVAL_MS`). */
export function tetoDoRecuoDoEnv(
  bruto: string | undefined,
  opcoes: { nome: string; avisar: Avisar },
): number | undefined {
  const valor = inteiroPositivoDoEnv(bruto);
  if (valor === undefined) return undefined;
  if (valor === null) {
    opcoes.avisar(
      `[env] invalid ${opcoes.nome} (${citar(bruto)}) — the empty-queue polling backoff stays OFF and the pace follows QUEUE_POLL_INTERVAL_MS. Fix it in .env if you wanted to space out the queries.`,
    );
    return undefined;
  }
  return valor;
}

/** Piso do polling a partir do env (`QUEUE_POLL_INTERVAL_MS`). */
export function intervaloDoPollingDoEnv(
  bruto: string | undefined,
  opcoes: { nome: string; padraoMs: number; avisar: Avisar },
): number {
  const valor = inteiroPositivoDoEnv(bruto);
  if (valor === undefined) return opcoes.padraoMs;
  if (valor === null) {
    opcoes.avisar(
      `[env] invalid ${opcoes.nome} (${citar(bruto)}) — using the default ${opcoes.padraoMs} ms.`,
    );
    return opcoes.padraoMs;
  }
  return valor;
}
