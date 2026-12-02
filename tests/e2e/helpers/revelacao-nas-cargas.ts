import type { Page } from "@playwright/test";

export const METODOS_DE_NAVEGACAO_REVELADOS: readonly string[] = [
  "goto",
  "reload",
  "goBack",
  "goForward",
];

export function embrulharANavegacao(page: Page, wait: () => Promise<void>): void {
  const target = page as unknown as Record<string, unknown>;
  for (const metodo of METODOS_DE_NAVEGACAO_REVELADOS) {
    const original = target[metodo];
    if (typeof original !== "function") continue;
    const enabled = (original as (...args: unknown[]) => unknown).bind(page);
    target[metodo] = async (...args: unknown[]): Promise<unknown> => {
      const response = await enabled(...args);
      const options = args[args.length - 1];
      const pediuCommit =
        typeof options === "object" && options !== null && (options as { waitUntil?: string }).waitUntil === "commit";
      if (!pediuCommit) await wait();
      return response;
    };
  }
}

export type EvidenciaDoErroDeServidor = {
  readonly digestsDoMarcador: readonly string[];
  readonly mensagensDoMarcador: readonly string[];
  readonly scripts: readonly string[];
};

export const EVIDENCIA_DE_ERRO_VAZIA: EvidenciaDoErroDeServidor = {
  digestsDoMarcador: [],
  mensagensDoMarcador: [],
  scripts: [],
};

export const SCRIPT_DE_ERRO_DE_BOUNDARY = /\$RX\("([^"]*)"\s*,\s*"((?:[^"\\]|\\.)*)"/;

export function digestDoErroDeServidor(evidence: EvidenciaDoErroDeServidor): string | null {
  const inMarcador = evidence.digestsDoMarcador.find((digest) => digest.length > 0);
  if (inMarcador !== undefined) return inMarcador;
  for (const script of evidence.scripts) {
    const find = script.match(SCRIPT_DE_ERRO_DE_BOUNDARY);
    if (find?.[2]) return find[2];
  }
  return null;
}

export function mensagemDaCaixaNaoRevelada(entrada: {
  readonly caixaPendente: string;
  readonly tetoMs: number;
  readonly url: string;
  readonly evidencia: EvidenciaDoErroDeServidor;
}): string {
  const withoutRevelation =
    `a caixa do streaming SSR (${entrada.caixaPendente}) não foi revelada em ${entrada.tetoMs} ms ` +
    `depois da carga de ${entrada.url}`;
  const digest = digestDoErroDeServidor(entrada.evidencia);
  if (digest === null) return `${withoutRevelation} — caixa órfã de verdade (issue #1374).`;
  const messageOfServer = entrada.evidencia.mensagensDoMarcador.find((m) => m.length > 0);
  return (
    `${withoutRevelation} — o boundary NÃO é caixa órfã: ele terminou em ERRO DE SERVIDOR ` +
    `(digest ${digest}${messageOfServer ? `, "${messageOfServer}"` : ""}). O servidor manda o ` +
    `cliente renderizar o boundary do zero e a caixa escondida fica na página; o defeito é de ` +
    `SERVIDOR, não da revelação (issue #1374).`
  );
}
