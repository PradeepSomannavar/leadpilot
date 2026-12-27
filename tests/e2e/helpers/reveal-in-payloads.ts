import type { Page } from "@playwright/test";

export const REVEALED_NAVIGATION_METHODS: readonly string[] = [
  "goto",
  "reload",
  "goBack",
  "goForward",
];

export function wrapNavigation(page: Page, wait: () => Promise<void>): void {
  const target = page as unknown as Record<string, unknown>;
  for (const metodo of REVEALED_NAVIGATION_METHODS) {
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

export type ServerErrorEvidence = {
  readonly digestsDoMarcador: readonly string[];
  readonly mensagensDoMarcador: readonly string[];
  readonly scripts: readonly string[];
};

export const EMPTY_ERROR_EVIDENCE: ServerErrorEvidence = {
  digestsDoMarcador: [],
  mensagensDoMarcador: [],
  scripts: [],
};

export const BOUNDARY_ERROR_SCRIPT = /\$RX\("([^"]*)"\s*,\s*"((?:[^"\\]|\\.)*)"/;

export function serverErrorDigest(evidence: ServerErrorEvidence): string | null {
  const inMarcador = evidence.digestsDoMarcador.find((digest) => digest.length > 0);
  if (inMarcador !== undefined) return inMarcador;
  for (const script of evidence.scripts) {
    const find = script.match(BOUNDARY_ERROR_SCRIPT);
    if (find?.[2]) return find[2];
  }
  return null;
}

export function unrevealedBoxMessage(entrada: {
  readonly caixaPendente: string;
  readonly tetoMs: number;
  readonly url: string;
  readonly evidencia: ServerErrorEvidence;
}): string {
  const withoutRevelation =
    `a caixa do streaming SSR (${entrada.caixaPendente}) não foi revelada em ${entrada.tetoMs} ms ` +
    `depois da carga de ${entrada.url}`;
  const digest = serverErrorDigest(entrada.evidencia);
  if (digest === null) return `${withoutRevelation} — caixa órfã de verdade (issue #1374).`;
  const messageOfServer = entrada.evidencia.mensagensDoMarcador.find((m) => m.length > 0);
  return (
    `${withoutRevelation} — o boundary NÃO é caixa órfã: ele terminou em ERRO DE SERVIDOR ` +
    `(digest ${digest}${messageOfServer ? `, "${messageOfServer}"` : ""}). O servidor manda o ` +
    `cliente renderizar o boundary do zero e a caixa escondida fica na página; o defeito é de ` +
    `SERVIDOR, não da revelação (issue #1374).`
  );
}
