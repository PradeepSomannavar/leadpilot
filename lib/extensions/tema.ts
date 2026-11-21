/**
 * O GANCHO de tema das extensões declarativas — o único ponto que transforma
 * uma contribuição de tema num bloco de CSS que o navegador executa.
 */

import { z } from "zod";

import { ehFormaDeValorPermitida, ehNomeDeToken } from "@/lib/branding/formas-de-valor";

/**
 * As paletas que uma extensão pode oferecer como tema. São as MESMAS cinco do
 * laboratório `app/design/lib/tokens.ts` (PALETTES), vertidas para cá como a …
 */
export const PALETAS_DE_TEMA = ["sage", "clay", "mist", "plum", "olive"] as const;
export type PaletaDeTema = (typeof PALETAS_DE_TEMA)[number];

export function ehPaletaDeTema(valor: unknown): valor is PaletaDeTema {
  return (PALETAS_DE_TEMA as readonly unknown[]).includes(valor);
}

/**
 * A allowlist de CHAVE do tema de extensão: só estes tokens podem ser
 * sobrescritos.
 */
export const CHAVES_DE_TOKEN_DO_TEMA = [
  "--color-bg",
  "--color-surface",
  "--color-surface-elevated",
  "--color-text",
  "--color-text-muted",
  "--color-text-subtle",
  "--color-border",
  "--color-border-strong",
  "--color-accent-50",
  "--color-accent-100",
  "--color-accent-200",
  "--color-accent-300",
  "--color-accent-400",
  "--color-accent-500",
  "--color-accent-600",
  "--color-accent-700",
  "--color-accent-800",
  "--color-accent-900",
  "--color-accent-950",
  "--color-accent",
  "--color-accent-fg",
  "--color-accent-soft",
  "--color-accent-hover",
] as const;
export type ChaveDeTokenDoTema = (typeof CHAVES_DE_TOKEN_DO_TEMA)[number];

type TokenMap = Partial<Record<ChaveDeTokenDoTema, string>>;

const mapDeTokens = () =>
  z
    .object(
      Object.fromEntries(
        CHAVES_DE_TOKEN_DO_TEMA.map((chave) => [
          chave,
          z
            .string()
            .min(1)
            .refine(ehFormaDeValorPermitida, {
              message: "token value outside the allowed forms (#rrggbb, rgb(), rgba(), var(--…))",
            })
            .optional(),
        ]),
      ),
    )
    .strict();

/**
 * O esquema da contribuição `contributions.theme`. Vive AQUI, e o manifesto
 * (`lib/extensions/manifest.ts`) o importa — uma só régua para o que o pacote …
 */
/**
 * As chaves do `claro` que mudam com o tema e não têm par no `escuro` — as que
 * vazariam o valor claro para o modo escuro (ver o cabeçalho).
 */
export function chavesSemParNoEscuro(tema: {
  readonly claro: Readonly<Record<string, unknown>>;
  readonly escuro: Readonly<Record<string, unknown>>;
}): string[] {
  return Object.keys(tema.claro).filter(
    (chave) => !/^--color-accent-\d+$/.test(chave) && !(chave in tema.escuro),
  );
}

export const esquemaDaContribuicaoDeTema = z
  .object({
    palette: z.enum(PALETAS_DE_TEMA),
    claro: mapDeTokens(),
    escuro: mapDeTokens(),
  })
  .strict()
  .superRefine((tema, ctx) => {
    const semPar = chavesSemParNoEscuro(tema);
    if (semPar.length > 0) {
      ctx.addIssue({
        code: "custom",
        path: ["escuro"],
        message: `token declared in light mode without a value in dark mode: ${semPar.join(", ")}`,
      });
    }
  });

export type TemaDeExtensao = z.infer<typeof esquemaDaContribuicaoDeTema>;

export function ehTemaDeExtensao(valor: unknown): valor is TemaDeExtensao {
  return esquemaDaContribuicaoDeTema.safeParse(valor).success;
}

/**
 * O escopo do tema da ORGANIZAÇÃO: o mesmo padrão de `ESCOPO_DA_ORGANIZACAO`
 * (`lib/branding/css.ts`), com o marcador próprio `[data-tema-extensao]` …
 */
export const ESCOPO_DO_TEMA_DA_ORGANIZACAO = [
  [":root:has([data-tema-extensao]), body:has([data-tema-extensao])", "claro"],
  [
    ':root[data-theme="dark"]:has([data-tema-extensao]), [data-theme="dark"] body:has([data-tema-extensao])',
    "escuro",
  ],
] as const;

/**
 * O escopo do tema da INSTALAÇÃO (#3790): a plataforma declara no `<html>`, e
 * não no `<body>` da organização.
 */
export const ESCOPO_DA_INSTALACAO = [
  [":root:root", "claro"],
  [':root:root[data-theme="dark"]', "escuro"],
] as const;

/**
 * As chaves que o tema da INSTALAÇÃO não pode tocar: a família
 * `--color-accent*` (rampa e papéis `-fg`/`-soft`/`-hover`).
 */
const PREFIXO_DA_COR_DE_ACAO = "--color-accent";

/** O tema sem as chaves de cor de ação — o que o layout RAIZ aplica. */
export function semAsChavesDaCorDeAcao(tema: TemaDeExtensao | null): TemaDeExtensao | null {
  if (tema === null) return null;
  const filtrar = (mapa: TokenMap): TokenMap =>
    Object.fromEntries(
      Object.entries(mapa).filter(([chave]) => !chave.startsWith(PREFIXO_DA_COR_DE_ACAO)),
    ) as TokenMap;
  return { ...tema, claro: filtrar(tema.claro), escuro: filtrar(tema.escuro) };
}

/** Sequências suspeitas no texto já montado — mesmo freio do `css.ts`. */
const SEQUENCIAS_SUSPEITAS = ["<", ";}"] as const;

function paraDiagnostico(valor: string): string {
  const curto = valor.length > 32 ? `${valor.slice(0, 32)}…` : valor;
  return curto.replace(/#[0-9a-fA-F]{3,8}/g, "#…");
}

export type MotivoDoTema = {
  readonly codigo:
    | "chave_fora_da_allowlist"
    | "valor_fora_da_régua"
    | "sem_par_no_escuro"
    | "saida_suspeita";
  readonly alvo: string;
  readonly detalhe: string;
};

export type CssDoTemaDeExtensao = {
  /** O texto pronto para o `<style>`, ou `null` — nunca uma string parcial. */
  readonly css: string | null;
  readonly motivos: readonly MotivoDoTema[];
};

function bloco(seletor: string, decls: readonly (readonly [string, string])[]): string {
  const linhas = decls.map(([nome, valor]) => `  ${nome}: ${valor};`);
  return `${seletor} {\n${linhas.join("\n")}\n}`;
}

function declaracoesDe(mapa: TokenMap): Array<[string, string]> {
  return (Object.entries(mapa) as Array<[string, string]>).sort(([a], [b]) =>
    a.localeCompare(b),
  );
}

/** O ATALHO da condição do dono: `null` no tema ⇒ `null` no CSS. */
export function cssDaExtensaoDeTema(
  tema: TemaDeExtensao | null,
  escopo: readonly (readonly [string, string])[] = ESCOPO_DO_TEMA_DA_ORGANIZACAO,
): CssDoTemaDeExtensao {
  const motivos: MotivoDoTema[] = [];
  if (tema === null) return { css: null, motivos };

  const semPar = chavesSemParNoEscuro(tema);
  if (semPar.length > 0) {
    motivos.push({
      codigo: "sem_par_no_escuro",
      alvo: semPar.join(", "),
      detalhe: "a token that changes with the theme declared only in light mode would leak into dark mode",
    });
    return { css: null, motivos };
  }

  const claras = declaracoesDe(tema.claro);
  const escuras = declaracoesDe(tema.escuro);
  const porTema = [
    ["claro", claras] as const,
    ["escuro", escuras] as const,
  ];

  const blocos: string[] = [];
  for (const [indice, [temaNome, decls]] of porTema.entries()) {
    if (decls.length === 0) continue;
    const seletor = escopo[indice]?.[0] ?? "";
    if (!seletor) {
      motivos.push({
        codigo: "saida_suspeita",
        alvo: temaNome,
        detalhe: "scope doesn't have the selector for this theme",
      });
      return { css: null, motivos };
    }
    for (const [nome, valor] of decls) {
      if (!ehNomeDeToken(nome)) {
        motivos.push({
          codigo: "chave_fora_da_allowlist",
          alvo: paraDiagnostico(nome),
          detalhe: "custom property name outside the --name-like-this form",
        });
        return { css: null, motivos };
      }
      if (!(CHAVES_DE_TOKEN_DO_TEMA as readonly string[]).includes(nome)) {
        motivos.push({
          codigo: "chave_fora_da_allowlist",
          alvo: paraDiagnostico(nome),
          detalhe: "token outside the extension theme's allowlist",
        });
        return { css: null, motivos };
      }
      if (!ehFormaDeValorPermitida(valor)) {
        motivos.push({
          codigo: "valor_fora_da_régua",
          alvo: nome,
          detalhe: `value isn't #rrggbb, rgb()/rgba() or var(--…): ${paraDiagnostico(valor)}`,
        });
        return { css: null, motivos };
      }
    }
    blocos.push(bloco(seletor, decls));
  }

  const css = blocos.join("\n");
  if (!css) return { css: null, motivos };

  const suspeita = SEQUENCIAS_SUSPEITAS.find((s) => css.includes(s));
  if (suspeita !== undefined) {
    motivos.push({
      codigo: "saida_suspeita",
      alvo: "css",
      detalhe: `the assembled output contains ${JSON.stringify(suspeita)}`,
    });
    return { css: null, motivos };
  }
  return { css, motivos };
}

/**
 * Uma linha lida do banco: a configuração da ORGANIZAÇÃO (onde mora a paleta
 * escolhida) e o `contributions` do manifesto do artefato vigente da extensão. …
 */
export type LeituraDeTemaDaOrganizacao = {
  readonly configuracao: { readonly theme?: unknown };
  readonly contribuicao: unknown;
};

/** Decide SE e QUAL tema aplicar a partir das extensões ativas da organização. */
export function temaAplicavel(
  linhas: readonly LeituraDeTemaDaOrganizacao[],
): TemaDeExtensao | null {
  const candidatos: TemaDeExtensao[] = [];
  for (const linha of linhas) {
    const temaBruto = (linha.contribuicao as { theme?: unknown } | null)?.theme;
    if (temaBruto === undefined) continue;
    const tema = esquemaDaContribuicaoDeTema.safeParse(temaBruto);
    if (!tema.success) continue;
    // A paleta que a organização escolheu tem de ser a que a extensão oferece.
    if (linha.configuracao.theme !== tema.data.palette) continue;
    candidatos.push(tema.data);
  }
  return candidatos.length === 1 ? candidatos[0]! : null;
}

/**
 * Normaliza UMA linha do select aninhado de `organization_extensions` para a
 * forma que `temaAplicavel` entende, sem confiar no formato exato que o …
 */
export function linhaBrutaDeTema(linha: unknown): LeituraDeTemaDaOrganizacao | null {
  if (typeof linha !== "object" || linha === null) return null;
  const r = linha as Record<string, unknown>;
  const config =
    r.configuration && typeof r.configuration === "object" && !Array.isArray(r.configuration)
      ? (r.configuration as Record<string, unknown>)
      : {};
  if (typeof config.theme !== "string") return null;

  const instalacoes = r.extension_installations;
  const instalacao = Array.isArray(instalacoes) ? instalacoes[0] : instalacoes;
  if (typeof instalacao !== "object" || instalacao === null) return null;
  const artefatos = (instalacao as Record<string, unknown>).extension_artifacts;
  const artefato = Array.isArray(artefatos) ? artefatos[0] : artefatos;
  if (typeof artefato !== "object" || artefato === null) return null;
  const manifest = (artefato as Record<string, unknown>).manifest;
  if (typeof manifest !== "object" || manifest === null) return null;

  return {
    configuracao: { theme: config.theme },
    contribuicao: (manifest as Record<string, unknown>).contributions,
  };
}