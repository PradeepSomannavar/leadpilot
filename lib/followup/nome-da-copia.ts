/**
 * Nome da cópia de uma linha que tem `unique (organization_id, name)` — o
 * ponteiro de fluxo de follow-up (`followup_flow_pointers`, teto 80) e o agente …
 */
export const MAX_FOLLOWUP_FLOW_NAME = 80;

/** O sufixo que ESTA função gera. Nome que termina nele está no meio da linhagem. */
const SUFIXO_DE_COPIA = / \((?:cópia|copy)(?: \d+)?\)$/;

export type OpcoesDeNomeDaCopia = {
  /** Teto da coluna `name`. 80 no fluxo de follow-up; 120 no agente. */
  teto?: number;
  /** Raiz quando o original é vazio: "Fluxo" (o padrão, do follow-up); "Agente" no agente. */
  raizVazia?: string;
};

/**
 * `slice` corta em unidade UTF-16: no limite, um emoji vira meia letra (um
 * surrogate sozinho), que o Postgres recusa no INSERT — o mesmo 500 por outra …
 */
function semMetadeDeEmoji(texto: string): string {
  return /[\uD800-\uDBFF]$/.test(texto) ? texto.slice(0, -1) : texto;
}

export function nomeDaCopia(
  original: string,
  ocupados: Iterable<string>,
  opcoes: OpcoesDeNomeDaCopia = {},
): string {
  const teto = opcoes.teto ?? MAX_FOLLOWUP_FLOW_NAME;
  const taken = new Set(
    Array.from(ocupados, (nome) => nome.replace(/ \(cópia(\s+\d+)?\)$/, " (copy$1)")),
  );
  const raiz = original.trim().replace(SUFIXO_DE_COPIA, "").trim() || opcoes.raizVazia || "Flow";
  for (let n = 1; n < 1000; n++) {
    const sufixo = n === 1 ? " (copy)" : ` (copy ${n})`;
    const nome =
      raiz.length + sufixo.length <= teto
        ? raiz + sufixo
        : semMetadeDeEmoji(raiz.slice(0, Math.max(0, teto - sufixo.length))) + sufixo;
    if (!taken.has(nome)) return nome;
  }
  // ponytail: 1000 cópias do mesmo nome é o teto; UUID no sufixo é o upgrade.
  return `${semMetadeDeEmoji(raiz.slice(0, Math.max(0, teto - 9)))} ${crypto.randomUUID().slice(0, 8)}`.slice(
    0,
    teto,
  );
}
