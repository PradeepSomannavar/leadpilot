import type { Page } from "@playwright/test";

export const METODOS_DE_NAVEGACAO_REVELADOS: readonly string[] = [
  "goto",
  "reload",
  "goBack",
  "goForward",
];

export function embrulharANavegacao(pagina: Page, esperar: () => Promise<void>): void {
  const alvo = pagina as unknown as Record<string, unknown>;
  for (const metodo of METODOS_DE_NAVEGACAO_REVELADOS) {
    const original = alvo[metodo];
    if (typeof original !== "function") continue;
    const ligado = (original as (...args: unknown[]) => unknown).bind(pagina);
    alvo[metodo] = async (...args: unknown[]): Promise<unknown> => {
      const resposta = await ligado(...args);
      const opcoes = args[args.length - 1];
      const pediuCommit =
        typeof opcoes === "object" && opcoes !== null && (opcoes as { waitUntil?: string }).waitUntil === "commit";
      if (!pediuCommit) await esperar();
      return resposta;
    };
  }
}

/** O que `test.ts` coleta da página quando a espera desiste. */
export type EvidenciaDoErroDeServidor = {
  /** Valores de `data-dgst` — o que o `$RX` escreveu no marcador do boundary. */
  readonly digestsDoMarcador: readonly string[];
  /** Valores de `data-msg` do mesmo marcador, quando o servidor mandou a mensagem. */
  readonly mensagensDoMarcador: readonly string[];
  /** Textos dos scripts da página — inclui o `$RX("B:N","<digest>")` cru. */
  readonly scripts: readonly string[];
};

/** Coleta que não achou nada — a página foi lida, e não havia erro de servidor. */
export const EVIDENCIA_DE_ERRO_VAZIA: EvidenciaDoErroDeServidor = {
  digestsDoMarcador: [],
  mensagensDoMarcador: [],
  scripts: [],
};

export const SCRIPT_DE_ERRO_DE_BOUNDARY = /\$RX\("([^"]*)"\s*,\s*"((?:[^"\\]|\\.)*)"/;

export function digestDoErroDeServidor(evidencia: EvidenciaDoErroDeServidor): string | null {
  const noMarcador = evidencia.digestsDoMarcador.find((digest) => digest.length > 0);
  if (noMarcador !== undefined) return noMarcador;
  for (const script of evidencia.scripts) {
    const achado = script.match(SCRIPT_DE_ERRO_DE_BOUNDARY);
    if (achado?.[2]) return achado[2];
  }
  return null;
}

export function mensagemDaCaixaNaoRevelada(entrada: {
  readonly caixaPendente: string;
  readonly tetoMs: number;
  readonly url: string;
  readonly evidencia: EvidenciaDoErroDeServidor;
}): string {
  const semRevelacao =
    `a caixa do streaming SSR (${entrada.caixaPendente}) não foi revelada em ${entrada.tetoMs} ms ` +
    `depois da carga de ${entrada.url}`;
  const digest = digestDoErroDeServidor(entrada.evidencia);
  if (digest === null) return `${semRevelacao} — caixa órfã de verdade (issue #1374).`;
  const mensagemDoServidor = entrada.evidencia.mensagensDoMarcador.find((m) => m.length > 0);
  return (
    `${semRevelacao} — o boundary NÃO é caixa órfã: ele terminou em ERRO DE SERVIDOR ` +
    `(digest ${digest}${mensagemDoServidor ? `, "${mensagemDoServidor}"` : ""}). O servidor manda o ` +
    `cliente renderizar o boundary do zero e a caixa escondida fica na página; o defeito é de ` +
    `SERVIDOR, não da revelação (issue #1374).`
  );
}
