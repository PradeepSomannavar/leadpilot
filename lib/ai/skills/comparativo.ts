
export interface ComparativoMatcher {


  any_keywords?: string[];
  probe_keywords?: string[];

  any_tags?: string[];
}

export interface ComparativoEntrada {
  description: string;
  body: string;
  matcher: ComparativoMatcher;
}

export interface ComparativoSkill {
  descricao_mudou: boolean;
  matcher_mudou: boolean;

  any_adicionadas: string[];

  any_removidas: string[];

  tags_adicionadas: string[];

  tags_removidas: string[];
  corpo_mudou: boolean;
  linhas_adicionadas: number;
  linhas_removidas: number;

  mudou_em: Array<"descricao" | "matcher" | "corpo">;

  resumo: string;
}


function diffList<T>(base: readonly T[], target: readonly T[]): { adicionadas: T[]; removidas: T[] } {
  const onTarget = new Set(target);
  const inBase = new Set(base);
  return {
    adicionadas: target.filter((x) => !inBase.has(x)),
    removidas: base.filter((x) => !onTarget.has(x)),
  };
}


export function diffLinhas(base: string, target: string): { adicionadas: number; removidas: number } {
  const rowsFrom = (text: string): string[] => (text === "" ? [] : text.split("\n"));
  const a = rowsFrom(base);
  const b = rowsFrom(target);
  const n = a.length;
  const m = b.length;

  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = 1; i <= n; i += 1) {
    const rowA = a[i - 1]!;
    const currentRow = dp[i]!;
    const previousRow = dp[i - 1]!;
    for (let j = 1; j <= m; j += 1) {
      currentRow[j] =
        rowA === b[j - 1]!
          ? previousRow[j - 1]! + 1
          : Math.max(previousRow[j]!, currentRow[j - 1]!);
    }
  }
  const lcs = dp[n]?.[m] ?? 0;
  return {
    adicionadas: m - lcs,
    removidas: n - lcs,
  };
}

const ARTICLE_FIELD: Record<ComparativoSkill["mudou_em"][number], string> = {
  descricao: "the description",
  matcher: "the activation keywords",
  corpo: "the procedure (body)",
};


function buildSummary(changedIn: ComparativoSkill["mudou_em"]): string {
  if (changedIn.length === 0) return "Nothing changed between the copy and the catalog.";
  if (changedIn.length === 1) return `Only ${ARTICLE_FIELD[changedIn[0]!]} changed`;
  const lastValue = changedIn[changedIn.length - 1]!;
  const before = changedIn.slice(0, -1).map((field) => ARTICLE_FIELD[field]);
  const text = `${before.join(", ")} e ${ARTICLE_FIELD[lastValue]}`;
  return `Mudou ${text}`;
}


export function compararSkill(org: ComparativoEntrada, catalog: ComparativoEntrada): ComparativoSkill {
  const description_changed = org.description !== catalog.description;

  const anyDiff = diffList(org.matcher.any_keywords ?? [], catalog.matcher.any_keywords ?? []);
  const tagsDiff = diffList(org.matcher.any_tags ?? [], catalog.matcher.any_tags ?? []);
  const matcher_changed =
    anyDiff.adicionadas.length > 0 ||
    anyDiff.removidas.length > 0 ||
    tagsDiff.adicionadas.length > 0 ||
    tagsDiff.removidas.length > 0;

  const rows = diffLinhas(org.body, catalog.body);
  const body_changed = rows.adicionadas > 0 || rows.removidas > 0;

  const changed_in: ComparativoSkill["mudou_em"] = [];
  if (description_changed) changed_in.push("descricao");
  if (matcher_changed) changed_in.push("matcher");
  if (body_changed) changed_in.push("corpo");

  return {
    descricao_mudou: description_changed,
    matcher_mudou: matcher_changed,
    any_adicionadas: anyDiff.adicionadas,
    any_removidas: anyDiff.removidas,
    tags_adicionadas: tagsDiff.adicionadas,
    tags_removidas: tagsDiff.removidas,
    corpo_mudou: body_changed,
    linhas_adicionadas: rows.adicionadas,
    linhas_removidas: rows.removidas,
    mudou_em: changed_in,
    resumo: buildSummary(changed_in),
  };
}