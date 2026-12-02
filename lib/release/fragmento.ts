import { z } from "zod";

export const Impacto = z.enum(["nada_mudou", "capacidade_nova", "exige_acao"]);
export type Impacto = z.infer<typeof Impacto>;

export const Secao = z.enum(["adicionado", "alterado", "corrigido"]);
export type Secao = z.infer<typeof Secao>;

export type Bump = "patch" | "minor" | "major";

export const BUMP_DO_IMPACTO = {
  nada_mudou: "patch",
  capacidade_nova: "minor",
  exige_acao: "minor",
} as const satisfies Record<Impacto, Bump>;

const SEVERITY: Record<Bump, number> = { patch: 0, minor: 1, major: 2 };

export interface Fragmento {
  arquivo: string;
  impacto: Impacto;
  secao: Secao;
  titulo: string;
  corpo: string;
  atencao: string | null;
}

const Frontmatter = z.object({
  impacto: Impacto,
  secao: Secao,
  titulo: z.string().trim().min(1, "titulo vazio"),
});

const FORBIDDEN: ReadonlyArray<{ re: RegExp; porque: string }> = [
  { re: /^#/, porque: "heading no corpo corta a seção na tela (VERSION_HEADING / findAttentionRange)" },
  { re: /⚠/, porque: "o heading de atenção é do gerador; um segundo aqui desloca o bloco" },
  { re: /^\s*\[[^\]]+\]:\s+https?:\/\//, porque: "referência de link fora do fim do arquivo aparece crua na tela" },
];

const VOCABULARY_CLOSED = new Set(["impacto", "secao"]);

function boldOpen(row: string): boolean {
  return ((row.match(/\*\*/g)?.length ?? 0) % 2) !== 0;
}

export class FragmentoInvalido extends Error {}

function splitFrontmatter(text: string): { campos: Record<string, string>; corpo: string } {
  const rows = text.replace(/^﻿/, "").split("\n");
  if ((rows[0] ?? "").trim() !== "---") {
    throw new FragmentoInvalido("falta o bloco `---` de abertura na primeira linha");
  }
  const end = rows.findIndex((l, i) => i > 0 && l.trim() === "---");
  if (end === -1) throw new FragmentoInvalido("falta o `---` que fecha o frontmatter");

  const fields: Record<string, string> = {};
  for (const rowLocal of rows.slice(1, end)) {
    if (!rowLocal.trim() || rowLocal.trim().startsWith("#")) continue;
    const sep = rowLocal.indexOf(":");
    if (sep === -1) throw new FragmentoInvalido(`linha de frontmatter sem \`:\` → ${rowLocal.trim()}`);
    const key = rowLocal.slice(0, sep).trim();
    const raw = rowLocal.slice(sep + 1);
    const value = (VOCABULARY_CLOSED.has(key) ? raw.replace(/\s+#.*$/, "") : raw).trim();
    const quotes = /^(["'])([\s\S]*)\1$/.exec(value);
    fields[key] = quotes ? quotes[2]! : value;
  }
  return { campos: fields, corpo: rows.slice(end + 1).join("\n").trim() };
}

const BRAND_ATTENTION = /^##\s+Requer atenção\s*$/i;

export function parseFragmento(file: string, textLocal: string): Fragmento {
  const { campos: fieldsLocal, corpo: body } = splitFrontmatter(textLocal);

  const parsed = Frontmatter.safeParse(fieldsLocal);
  if (!parsed.success) {
    const detail = parsed.error.issues
      .map((i) => `${i.path.join(".") || "(raiz)"}: ${i.message}`)
      .join("; ");
    throw new FragmentoInvalido(`frontmatter inválido → ${detail}`);
  }

  const rowsLocal = body.split("\n");
  const iAttention = rowsLocal.findIndex((l) => BRAND_ATTENTION.test(l.trim()));
  const rowsBody = iAttention === -1 ? rowsLocal : rowsLocal.slice(0, iAttention);
  const rowsAttention = iAttention === -1 ? [] : rowsLocal.slice(iAttention + 1);

  for (const [n, rowLocal2] of [...rowsBody, ...rowsAttention].entries()) {
    for (const { re, porque: why } of FORBIDDEN) {
      if (re.test(rowLocal2)) throw new FragmentoInvalido(`linha ${n + 1}: ${why} → ${rowLocal2.trim()}`);
    }
    if (boldOpen(rowLocal2)) {
      throw new FragmentoInvalido(
        `linha ${n + 1}: \`**\` que não fecha na mesma linha chega à tela com os asteriscos literais`,
      );
    }
  }

  const textBody = rowsBody.join("\n").trim();
  if (!textBody) throw new FragmentoInvalido("corpo vazio: é ele que o dono da VPS lê na tela");

  const attention = rowsAttention.join("\n").trim() || null;

  if (parsed.data.impacto === "exige_acao" && !attention) {
    throw new FragmentoInvalido(
      "`impacto: exige_acao` sem bloco `## Requer atenção`: o operador precisa saber o que fazer",
    );
  }
  if (attention && parsed.data.impacto !== "exige_acao") {
    throw new FragmentoInvalido(
      `bloco \`## Requer atenção\` com \`impacto: ${parsed.data.impacto}\`: se há ação a fazer, o impacto é \`exige_acao\``,
    );
  }

  return { arquivo: file, ...parsed.data, corpo: textBody, atencao: attention };
}

export function calcularBump(impacts: readonly Impacto[], requestMajor = false): Bump {
  if (impacts.length === 0) {
    throw new FragmentoInvalido("nenhum fragmento em `.changes/`: não há versão a cortar");
  }
  if (requestMajor) return "major";
  return impacts
    .map((i) => BUMP_DO_IMPACTO[i])
    .reduce((a, b) => (SEVERITY[b] > SEVERITY[a] ? b : a));
}

export function proximaVersao(current: string, bump: Bump): string {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(current.trim().replace(/^v/i, ""));
  if (!m) throw new FragmentoInvalido(`versão base não é X.Y.Z → ${current}`);
  const [largest, smaller, correction] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (bump === "major") return `${largest + 1}.0.0`;
  if (bump === "minor") return `${largest}.${smaller + 1}.0`;
  return `${largest}.${smaller}.${correction + 1}`;
}
