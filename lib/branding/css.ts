

/**
 * A serialização dos tokens da marca em CSS — a única parte deste sistema que
 * escreve texto que o navegador executa. Falha FECHADA: na dúvida, `null`.
 */
import { GRAUS, stop } from "./rampa";
import { ehFormaDeValorPermitida, ehNomeDeToken } from "./formas-de-valor";
import type { CorResolvida } from "./resolve";

export type CodigoDoCss =
  | "nome_de_token_invalido"
  | "valor_fora_da_allowlist"
  | "saida_suspeita"
  | "token_nao_serializado";

export type MotivoDoCss = {
  readonly codigo: CodigoDoCss;
  readonly alvo: string | null;
  readonly detalhe: string;
};

export type CssDaMarca = {

  /** O texto pronto para o `<style>`, ou `null` — nunca uma string parcial. */
  readonly css: string | null;
  readonly motivos: readonly MotivoDoCss[];
};




/** Sequências que não podem existir na saída, checadas no texto JÁ montado. */
const SUSPICIOUS_SEQUENCES = ["<", ";}"] as const;


/** Corta o valor para caber num log e tira hex de dentro (ver `resolve.ts`). */
function toDiagnostic(value: string): string {
  const short = value.length > 32 ? `${value.slice(0, 32)}…` : value;
  return short.replace(/#[0-9a-fA-F]{3,8}/g, "#…");
}

type Declaration = readonly [nome: string, valor: string];

function declarationsOfTheme(color: CorResolvida, theme: "claro" | "escuro"): Declaration[] {


  const output: Declaration[] = [["--color-brand", color.semente]];
  const derived = color.derivada;
  if (!derived) return output;



  const source = theme === "escuro" && color.corEscura ? color.corEscura.derivada : derived;
  const t = theme === "claro" ? source.claro : source.escuro;



  for (const [i, degree] of GRAUS.entries()) {
    output.push([`--color-accent-${degree}`, stop(source.rampa, i + t.deslocamento)]);
  }

  output.push(
    ["--color-accent", t.accent],
    ["--color-accent-fg", t.accentFg],
    ["--color-accent-hover", t.accentHover],
    ["--color-accent-soft", t.accentSoft],
  );
  return output;
}


export const ESCOPO_DA_INSTALACAO = [
  [":root:root", "claro"],
  [':root:root[data-theme="dark"]', "escuro"],
] as const;


export const ESCOPO_DA_ORGANIZACAO = [
  ["body:has([data-marca-org])", "claro"],
  ['[data-theme="dark"] body:has([data-marca-org])', "escuro"],
] as const;

export type EscopoDaMarca = typeof ESCOPO_DA_INSTALACAO | typeof ESCOPO_DA_ORGANIZACAO;

function buildBlock(selector: string, decls: readonly Declaration[]): string {
  const rows = decls.map(([name, value]) => `  ${name}: ${value};`);
  return `${selector} {\n${rows.join("\n")}\n}`;
}


export function cssDaMarca(
  color: CorResolvida | null,
  scope: EscopoDaMarca = ESCOPO_DA_INSTALACAO,
): CssDaMarca {
  if (!color) return { css: null, motivos: [] };

  const reasons: MotivoDoCss[] = [];



  for (const m of color.derivada?.motivos ?? []) {
    if (m.codigo !== "semantica_deslocada") continue;
    reasons.push({
      codigo: "token_nao_serializado",
      alvo: m.alvo,
      detalhe:
        `the derivation moved this semantic in the ${m.tema ?? "?"} theme, but this phase's CSS doesn't emit it: the -bg/-fg companions don't come from the scale`,
    });
  }

  const blocks: string[] = [];
  for (const [selector, theme] of scope) {
    const decls = declarationsOfTheme(color, theme);
    for (const [name, value] of decls) {
      if (!ehNomeDeToken(name)) {
        reasons.push({
          codigo: "nome_de_token_invalido",
          alvo: toDiagnostic(name),
          detalhe: "custom property name outside the --name-like-this form",
        });
        return { css: null, motivos: reasons };
      }
      if (!ehFormaDeValorPermitida(value)) {
        reasons.push({
          codigo: "valor_fora_da_allowlist",
          alvo: name,
          detalhe: `value isn't #rrggbb, rgb()/rgba() or var(--…): ${toDiagnostic(value)}`,
        });
        return { css: null, motivos: reasons };
      }
    }
    blocks.push(buildBlock(selector, decls));
  }

  const css = blocks.join("\n");
  const suspicious = SUSPICIOUS_SEQUENCES.find((s) => css.includes(s));
  if (suspicious !== undefined) {


    // Rede de segurança: se ela disparar, a allowlist acima tem um furo. Devolver
    // a saída "quase certa" seria injetar o furo na página.
    reasons.push({
      codigo: "saida_suspeita",
      alvo: null,
      detalhe: `the assembled output contains ${JSON.stringify(suspicious)}`,
    });
    return { css: null, motivos: reasons };
  }

  return { css, motivos: reasons };
}
