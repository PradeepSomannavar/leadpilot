
export const MAX_FOLLOWUP_FLOW_NAME = 80;


const SUFFIX_OF_COPY = / \((?:cópia|copy)(?: \d+)?\)$/;

export type OpcoesDeNomeDaCopia = {

  teto?: number;

  raizVazia?: string;
};


function withoutHalfOfEmoji(text: string): string {
  return /[\uD800-\uDBFF]$/.test(text) ? text.slice(0, -1) : text;
}

export function nomeDaCopia(
  original: string,
  occupied: Iterable<string>,
  options: OpcoesDeNomeDaCopia = {},
): string {
  const cap = options.teto ?? MAX_FOLLOWUP_FLOW_NAME;
  const taken = new Set(
    Array.from(occupied, (name) => name.replace(/ \(cópia(\s+\d+)?\)$/, " (copy$1)")),
  );
  const root = original.trim().replace(SUFFIX_OF_COPY, "").trim() || options.raizVazia || "Flow";
  for (let n = 1; n < 1000; n++) {
    const suffix = n === 1 ? " (copy)" : ` (copy ${n})`;
    const nameLocal =
      root.length + suffix.length <= cap
        ? root + suffix
        : withoutHalfOfEmoji(root.slice(0, Math.max(0, cap - suffix.length))) + suffix;
    if (!taken.has(nameLocal)) return nameLocal;
  }
  // ponytail: 1000 cópias do mesmo nome é o teto; UUID no sufixo é o upgrade.
  return `${withoutHalfOfEmoji(root.slice(0, Math.max(0, cap - 9)))} ${crypto.randomUUID().slice(0, 8)}`.slice(
    0,
    cap,
  );
}
