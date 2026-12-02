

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

const mapOfTokens = () =>
  z
    .object(
      Object.fromEntries(
        CHAVES_DE_TOKEN_DO_TEMA.map((key) => [
          key,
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



export function chavesSemParNoEscuro(tema: {
  readonly claro: Readonly<Record<string, unknown>>;
  readonly escuro: Readonly<Record<string, unknown>>;
}): string[] {
  return Object.keys(tema.claro).filter(
    (keyLocal) => !/^--color-accent-\d+$/.test(keyLocal) && !(keyLocal in tema.escuro),
  );
}

export const esquemaDaContribuicaoDeTema = z
  .object({
    palette: z.enum(PALETAS_DE_TEMA),
    claro: mapOfTokens(),
    escuro: mapOfTokens(),
  })
  .strict()
  .superRefine((tema, ctx) => {
    const withoutPair = chavesSemParNoEscuro(tema);
    if (withoutPair.length > 0) {
      ctx.addIssue({
        code: "custom",
        path: ["escuro"],
        message: `token declared in light mode without a value in dark mode: ${withoutPair.join(", ")}`,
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


export const ESCOPO_DA_INSTALACAO = [
  [":root:root", "claro"],
  [':root:root[data-theme="dark"]', "escuro"],
] as const;

/**
 * As chaves que o tema da INSTALAÇÃO não pode tocar: a família
 * `--color-accent*` (rampa e papéis `-fg`/`-soft`/`-hover`).
 */
const ACTION_COLOR_PREFIX = "--color-accent";


export function semAsChavesDaCorDeAcao(tema: TemaDeExtensao | null): TemaDeExtensao | null {
  if (tema === null) return null;
  const filterLocal = (mapLocal: TokenMap): TokenMap =>
    Object.fromEntries(
      Object.entries(mapLocal).filter(([keyLocal2]) => !keyLocal2.startsWith(ACTION_COLOR_PREFIX)),
    ) as TokenMap;
  return { ...tema, claro: filterLocal(tema.claro), escuro: filterLocal(tema.escuro) };
}


const SUSPICIOUS_SEQUENCES = ["<", ";}"] as const;

function forDiagnostics(valor: string): string {
  const short = valor.length > 32 ? `${valor.slice(0, 32)}…` : valor;
  return short.replace(/#[0-9a-fA-F]{3,8}/g, "#…");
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

  readonly css: string | null;
  readonly motivos: readonly MotivoDoTema[];
};

function block(selector: string, decls: readonly (readonly [string, string])[]): string {
  const rows = decls.map(([nome, valor]) => `  ${nome}: ${valor};`);
  return `${selector} {\n${rows.join("\n")}\n}`;
}

function declarationsOf(mapLocal2: TokenMap): Array<[string, string]> {
  return (Object.entries(mapLocal2) as Array<[string, string]>).sort(([a], [b]) =>
    a.localeCompare(b),
  );
}


export function cssDaExtensaoDeTema(
  tema: TemaDeExtensao | null,
  scope: readonly (readonly [string, string])[] = ESCOPO_DO_TEMA_DA_ORGANIZACAO,
): CssDoTemaDeExtensao {
  const reasons: MotivoDoTema[] = [];
  if (tema === null) return { css: null, motivos: reasons };

  const withoutPairLocal = chavesSemParNoEscuro(tema);
  if (withoutPairLocal.length > 0) {
    reasons.push({
      codigo: "sem_par_no_escuro",
      alvo: withoutPairLocal.join(", "),
      detalhe: "a token that changes with the theme declared only in light mode would leak into dark mode",
    });
    return { css: null, motivos: reasons };
  }

  const light = declarationsOf(tema.claro);
  const dark = declarationsOf(tema.escuro);
  const byTheme = [
    ["claro", light] as const,
    ["escuro", dark] as const,
  ];

  const blocks: string[] = [];
  for (const [index, [themeName, decls]] of byTheme.entries()) {
    if (decls.length === 0) continue;
    const selectorLocal1 = scope[index]?.[0] ?? "";
    if (!selectorLocal1) {
      reasons.push({
        codigo: "saida_suspeita",
        alvo: themeName,
        detalhe: "scope doesn't have the selector for this theme",
      });
      return { css: null, motivos: reasons };
    }
    for (const [nome, valor] of decls) {
      if (!ehNomeDeToken(nome)) {
        reasons.push({
          codigo: "chave_fora_da_allowlist",
          alvo: forDiagnostics(nome),
          detalhe: "custom property name outside the --name-like-this form",
        });
        return { css: null, motivos: reasons };
      }
      if (!(CHAVES_DE_TOKEN_DO_TEMA as readonly string[]).includes(nome)) {
        reasons.push({
          codigo: "chave_fora_da_allowlist",
          alvo: forDiagnostics(nome),
          detalhe: "token outside the extension theme's allowlist",
        });
        return { css: null, motivos: reasons };
      }
      if (!ehFormaDeValorPermitida(valor)) {
        reasons.push({
          codigo: "valor_fora_da_régua",
          alvo: nome,
          detalhe: `value isn't #rrggbb, rgb()/rgba() or var(--…): ${forDiagnostics(valor)}`,
        });
        return { css: null, motivos: reasons };
      }
    }
    blocks.push(block(selectorLocal1, decls));
  }

  const css = blocks.join("\n");
  if (!css) return { css: null, motivos: reasons };

  const suspected = SUSPICIOUS_SEQUENCES.find((s) => css.includes(s));
  if (suspected !== undefined) {
    reasons.push({
      codigo: "saida_suspeita",
      alvo: "css",
      detalhe: `the assembled output contains ${JSON.stringify(suspected)}`,
    });
    return { css: null, motivos: reasons };
  }
  return { css, motivos: reasons };
}


export type LeituraDeTemaDaOrganizacao = {
  readonly configuracao: { readonly theme?: unknown };
  readonly contribuicao: unknown;
};


export function temaAplicavel(
  rowsLocal: readonly LeituraDeTemaDaOrganizacao[],
): TemaDeExtensao | null {
  const candidates: TemaDeExtensao[] = [];
  for (const row of rowsLocal) {
    const themeRaw = (row.contribuicao as { theme?: unknown } | null)?.theme;
    if (themeRaw === undefined) continue;
    const tema = esquemaDaContribuicaoDeTema.safeParse(themeRaw);
    if (!tema.success) continue;

    if (row.configuracao.theme !== tema.data.palette) continue;
    candidates.push(tema.data);
  }
  return candidates.length === 1 ? candidates[0]! : null;
}

/**
 * Normaliza UMA linha do select aninhado de `organization_extensions` para a
 * forma que `temaAplicavel` entende, sem confiar no formato exato que o …
 */
export function linhaBrutaDeTema(rowLocal: unknown): LeituraDeTemaDaOrganizacao | null {
  if (typeof rowLocal !== "object" || rowLocal === null) return null;
  const r = rowLocal as Record<string, unknown>;
  const config =
    r.configuration && typeof r.configuration === "object" && !Array.isArray(r.configuration)
      ? (r.configuration as Record<string, unknown>)
      : {};
  if (typeof config.theme !== "string") return null;

  const installations = r.extension_installations;
  const installation = Array.isArray(installations) ? installations[0] : installations;
  if (typeof installation !== "object" || installation === null) return null;
  const artifacts = (installation as Record<string, unknown>).extension_artifacts;
  const artifact = Array.isArray(artifacts) ? artifacts[0] : artifacts;
  if (typeof artifact !== "object" || artifact === null) return null;
  const manifest = (artifact as Record<string, unknown>).manifest;
  if (typeof manifest !== "object" || manifest === null) return null;

  return {
    configuracao: { theme: config.theme },
    contribuicao: (manifest as Record<string, unknown>).contributions,
  };
}
