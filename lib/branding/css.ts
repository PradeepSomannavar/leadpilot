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

/** `--nome-do-token`. Sem maiúscula, sem escape, sem espaço. */

/** Sequências que não podem existir na saída, checadas no texto JÁ montado. */
const SEQUENCIAS_SUSPEITAS = ["<", ";}"] as const;

/** Corta o valor para caber num log e tira hex de dentro (ver `resolve.ts`). */
function paraDiagnostico(valor: string): string {
  const curto = valor.length > 32 ? `${valor.slice(0, 32)}…` : valor;
  return curto.replace(/#[0-9a-fA-F]{3,8}/g, "#…");
}

type Declaracao = readonly [nome: string, valor: string];

function declaracoesDoTema(cor: CorResolvida, tema: "claro" | "escuro"): Declaracao[] {
  // `--color-brand` sai SEMPRE que há semente, inclusive quando ela não pinta
  // (marca acromática, papel só de identidade).
  const saida: Declaracao[] = [["--color-brand", cor.semente]];
  const derivada = cor.derivada;
  if (!derivada) return saida;

  // Só o ESCURO troca de fonte: com `corEscura` preenchida, o bloco
  // `[data-theme="dark"]` deriva da segunda semente pela MESMA `derivarMarca` …
  const fonte = tema === "escuro" && cor.corEscura ? cor.corEscura.derivada : derivada;
  const t = tema === "claro" ? fonte.claro : fonte.escuro;

  // Os 11 stops saem JÁ DESLOCADOS, e por isso podem diferir entre os dois
  // blocos.
  for (const [i, grau] of GRAUS.entries()) {
    saida.push([`--color-accent-${grau}`, stop(fonte.rampa, i + t.deslocamento)]);
  }

  saida.push(
    ["--color-accent", t.accent],
    ["--color-accent-fg", t.accentFg],
    ["--color-accent-hover", t.accentHover],
    ["--color-accent-soft", t.accentSoft],
  );
  return saida;
}

/** O escopo da INSTALAÇÃO: o documento inteiro, pela raiz. */
export const ESCOPO_DA_INSTALACAO = [
  [":root:root", "claro"],
  [':root:root[data-theme="dark"]', "escuro"],
] as const;

/** O escopo da ORGANIZAÇÃO: o `<body>`, enquanto existir a subárvore de `/app`. */
export const ESCOPO_DA_ORGANIZACAO = [
  ["body:has([data-marca-org])", "claro"],
  ['[data-theme="dark"] body:has([data-marca-org])', "escuro"],
] as const;

export type EscopoDaMarca = typeof ESCOPO_DA_INSTALACAO | typeof ESCOPO_DA_ORGANIZACAO;

function montarBloco(seletor: string, decls: readonly Declaracao[]): string {
  const linhas = decls.map(([nome, valor]) => `  ${nome}: ${valor};`);
  return `${seletor} {\n${linhas.join("\n")}\n}`;
}

/** Os tokens da marca em CSS, ou `null` com o motivo. */
export function cssDaMarca(
  cor: CorResolvida | null,
  escopo: EscopoDaMarca = ESCOPO_DA_INSTALACAO,
): CssDaMarca {
  if (!cor) return { css: null, motivos: [] };

  const motivos: MotivoDoCss[] = [];

  // As semânticas (`--color-success` e irmãs) SÃO reconciliadas pela derivação,
  // mas não são serializadas nesta fase — e isso precisa aparecer, senão o …
  for (const m of cor.derivada?.motivos ?? []) {
    if (m.codigo !== "semantica_deslocada") continue;
    motivos.push({
      codigo: "token_nao_serializado",
      alvo: m.alvo,
      detalhe:
        `the derivation moved this semantic in the ${m.tema ?? "?"} theme, but this phase's CSS doesn't emit it: the -bg/-fg companions don't come from the scale`,
    });
  }

  const blocos: string[] = [];
  for (const [seletor, tema] of escopo) {
    const decls = declaracoesDoTema(cor, tema);
    for (const [nome, valor] of decls) {
      if (!ehNomeDeToken(nome)) {
        motivos.push({
          codigo: "nome_de_token_invalido",
          alvo: paraDiagnostico(nome),
          detalhe: "custom property name outside the --name-like-this form",
        });
        return { css: null, motivos };
      }
      if (!ehFormaDeValorPermitida(valor)) {
        motivos.push({
          codigo: "valor_fora_da_allowlist",
          alvo: nome,
          detalhe: `value isn't #rrggbb, rgb()/rgba() or var(--…): ${paraDiagnostico(valor)}`,
        });
        return { css: null, motivos };
      }
    }
    blocos.push(montarBloco(seletor, decls));
  }

  const css = blocos.join("\n");
  const suspeita = SEQUENCIAS_SUSPEITAS.find((s) => css.includes(s));
  if (suspeita !== undefined) {
    // Rede de segurança: se ela disparar, a allowlist acima tem um furo. Devolver
    // a saída "quase certa" seria injetar o furo na página.
    motivos.push({
      codigo: "saida_suspeita",
      alvo: null,
      detalhe: `the assembled output contains ${JSON.stringify(suspeita)}`,
    });
    return { css: null, motivos };
  }

  return { css, motivos };
}
