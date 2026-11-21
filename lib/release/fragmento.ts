/**
 * O fragmento que cada PR traz em `.changes/` — leitura, validação e o cálculo
 * do número que eles produzem juntos.
 */
import { z } from "zod";

/**
 * O que acontece com quem JÁ roda o sistema numa VPS. Os nomes são a pergunta,
 * não a resposta — o número é consequência, e vem de `BUMP_DO_IMPACTO`.
 */
export const Impacto = z.enum(["nada_mudou", "capacidade_nova", "exige_acao"]);
export type Impacto = z.infer<typeof Impacto>;

/** As três de Keep a Changelog que este produto usa de fato. */
export const Secao = z.enum(["adicionado", "alterado", "corrigido"]);
export type Secao = z.infer<typeof Secao>;

export type Bump = "patch" | "minor" | "major";

/**
 * Fonte ÚNICA da tradução efeito → número. `calcularBump` deriva daqui em vez
 * de repetir as strings:
 */
export const BUMP_DO_IMPACTO = {
  nada_mudou: "patch",
  capacidade_nova: "minor",
  // Não é major. Decisão do dono (07/10): "Major update é somente quando eu
  // pedir.
  exige_acao: "minor",
} as const satisfies Record<Impacto, Bump>;

/** Severidade crescente. `calcularBump` devolve o máximo do conjunto. */
const SEVERIDADE: Record<Bump, number> = { patch: 0, minor: 1, major: 2 };

export interface Fragmento {
  /** Nome do arquivo, para a mensagem de erro apontar o culpado. */
  arquivo: string;
  impacto: Impacto;
  secao: Secao;
  titulo: string;
  /** Prosa em pt-BR, verbatim — nunca reflua: veja `montar-secao.ts`. */
  corpo: string;
  /** Presente só quando `impacto: exige_acao`. */
  atencao: string | null;
}

const Frontmatter = z.object({
  impacto: Impacto,
  secao: Secao,
  titulo: z.string().trim().min(1, "titulo vazio"),
});

/**
 * Cada regra abaixo é um comportamento MEDIDO do parser da tela
 * (`lib/system/changelog.ts`), não gosto:
 */
const PROIBIDO: ReadonlyArray<{ re: RegExp; porque: string }> = [
  { re: /^#/, porque: "heading no corpo corta a seção na tela (VERSION_HEADING / findAttentionRange)" },
  { re: /⚠/, porque: "o heading de atenção é do gerador; um segundo aqui desloca o bloco" },
  { re: /^\s*\[[^\]]+\]:\s+https?:\/\//, porque: "referência de link fora do fim do arquivo aparece crua na tela" },
];

/** Campos cujo valor é uma palavra de uma lista: só neles ` #` inicia comentário. */
const VOCABULARIO_FECHADO = new Set(["impacto", "secao"]);

/** `**` precisa fechar na MESMA linha: a regex do renderizador é single-line. */
function negritoAberto(linha: string): boolean {
  return ((linha.match(/\*\*/g)?.length ?? 0) % 2) !== 0;
}

export class FragmentoInvalido extends Error {}

/** Frontmatter à mão: o projeto não tem parser de YAML entre as dependências. */
function separarFrontmatter(texto: string): { campos: Record<string, string>; corpo: string } {
  const linhas = texto.replace(/^﻿/, "").split("\n");
  if ((linhas[0] ?? "").trim() !== "---") {
    throw new FragmentoInvalido("falta o bloco `---` de abertura na primeira linha");
  }
  const fim = linhas.findIndex((l, i) => i > 0 && l.trim() === "---");
  if (fim === -1) throw new FragmentoInvalido("falta o `---` que fecha o frontmatter");

  const campos: Record<string, string> = {};
  for (const linha of linhas.slice(1, fim)) {
    if (!linha.trim() || linha.trim().startsWith("#")) continue;
    const sep = linha.indexOf(":");
    if (sep === -1) throw new FragmentoInvalido(`linha de frontmatter sem \`:\` → ${linha.trim()}`);
    const chave = linha.slice(0, sep).trim();
    // Comentário à direita só existe em campo de vocabulário FECHADO. Em
    // `titulo`, que é texto livre, ` #` é conteúdo:
    const cru = linha.slice(sep + 1);
    const valor = (VOCABULARIO_FECHADO.has(chave) ? cru.replace(/\s+#.*$/, "") : cru).trim();
    // ⚠️ SÓ TIRA ASPA COM PAR. O `replace(/^["']|["']$/g, "")` que morava aqui
    // tirava cada ponta INDEPENDENTE, e um título com aspa no meio saía torto:
    const aspas = /^(["'])([\s\S]*)\1$/.exec(valor);
    campos[chave] = aspas ? aspas[2]! : valor;
  }
  return { campos, corpo: linhas.slice(fim + 1).join("\n").trim() };
}

/** O bloco de aviso é opcional e marcado por `## Requer atenção` no fragmento. */
const MARCA_ATENCAO = /^##\s+Requer atenção\s*$/i;

export function parseFragmento(arquivo: string, texto: string): Fragmento {
  const { campos, corpo } = separarFrontmatter(texto);

  const parsed = Frontmatter.safeParse(campos);
  if (!parsed.success) {
    const detalhe = parsed.error.issues
      .map((i) => `${i.path.join(".") || "(raiz)"}: ${i.message}`)
      .join("; ");
    throw new FragmentoInvalido(`frontmatter inválido → ${detalhe}`);
  }

  // A marca de atenção é a única exceção à proibição de heading, e some antes
  // da varredura: quem emite o heading de verdade é o gerador.
  const linhas = corpo.split("\n");
  const iAtencao = linhas.findIndex((l) => MARCA_ATENCAO.test(l.trim()));
  const linhasCorpo = iAtencao === -1 ? linhas : linhas.slice(0, iAtencao);
  const linhasAtencao = iAtencao === -1 ? [] : linhas.slice(iAtencao + 1);

  for (const [n, linha] of [...linhasCorpo, ...linhasAtencao].entries()) {
    for (const { re, porque } of PROIBIDO) {
      if (re.test(linha)) throw new FragmentoInvalido(`linha ${n + 1}: ${porque} → ${linha.trim()}`);
    }
    if (negritoAberto(linha)) {
      throw new FragmentoInvalido(
        `linha ${n + 1}: \`**\` que não fecha na mesma linha chega à tela com os asteriscos literais`,
      );
    }
  }

  const textoCorpo = linhasCorpo.join("\n").trim();
  if (!textoCorpo) throw new FragmentoInvalido("corpo vazio: é ele que o dono da VPS lê na tela");

  const atencao = linhasAtencao.join("\n").trim() || null;

  // As duas direções do cruzamento, porque cada uma é um defeito distinto:
  // aviso sem `exige_acao` some da caixa destacada;
  if (parsed.data.impacto === "exige_acao" && !atencao) {
    throw new FragmentoInvalido(
      "`impacto: exige_acao` sem bloco `## Requer atenção`: o operador precisa saber o que fazer",
    );
  }
  if (atencao && parsed.data.impacto !== "exige_acao") {
    throw new FragmentoInvalido(
      `bloco \`## Requer atenção\` com \`impacto: ${parsed.data.impacto}\`: se há ação a fazer, o impacto é \`exige_acao\``,
    );
  }

  return { arquivo, ...parsed.data, corpo: textoCorpo, atencao };
}

/**
 * O número que o conjunto produz. Sem fragmento não há resposta — e devolver
 * `patch` no vazio seria inventar uma release que ninguém descreveu.
 */
export function calcularBump(impactos: readonly Impacto[], pedidoMajor = false): Bump {
  if (impactos.length === 0) {
    throw new FragmentoInvalido("nenhum fragmento em `.changes/`: não há versão a cortar");
  }
  if (pedidoMajor) return "major";
  return impactos
    .map((i) => BUMP_DO_IMPACTO[i])
    .reduce((a, b) => (SEVERIDADE[b] > SEVERIDADE[a] ? b : a));
}

/** `1.6.0` + `minor` → `1.7.0`. Recusa o que não for `X.Y.Z` de inteiros. */
export function proximaVersao(atual: string, bump: Bump): string {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(atual.trim().replace(/^v/i, ""));
  if (!m) throw new FragmentoInvalido(`versão base não é X.Y.Z → ${atual}`);
  const [maior, menor, correcao] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (bump === "major") return `${maior + 1}.0.0`;
  if (bump === "minor") return `${maior}.${menor + 1}.0`;
  return `${maior}.${menor}.${correcao + 1}`;
}
