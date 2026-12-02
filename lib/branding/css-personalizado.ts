import postcss, { type Root } from "postcss";

import { ESCOPO_DA_INSTALACAO } from "@/lib/extensions/tema";
import { valorDaInstalacao } from "@/lib/instalacao/config";

export const CHAVE_CSS_PERSONALIZADO = "APP_CUSTOM_CSS";

export const CHAVE_CSS_PERSONALIZADO_ESCURO = "APP_CUSTOM_CSS_DARK";
export const CSS_PERSONALIZADO_MAX_BYTES = 16 * 1024;


export type EscopoDoCssPersonalizado = "claro" | "escuro";


const SCOPE_PREFIX: Record<EscopoDoCssPersonalizado, string> = {
  claro: ESCOPO_DA_INSTALACAO[0][0],
  escuro: ESCOPO_DA_INSTALACAO[1][0],
};

const TTL_MEMO_MS = 30_000;

export const PROPRIEDADES_VISUAIS: ReadonlySet<string> = new Set([
  "color",
  "background-color",
  "border-color",
  "border-top-color",
  "border-right-color",
  "border-bottom-color",
  "border-left-color",
  "border-radius",
  "border-top-left-radius",
  "border-top-right-radius",
  "border-bottom-left-radius",
  "border-bottom-right-radius",
  "border-width",
  "border-style",
  "box-shadow",
  "outline-color",
  "outline-width",
  "outline-style",
  "font-family",
  "font-size",
  "font-style",
  "font-weight",
  "line-height",
  "letter-spacing",
  "text-align",
  "text-decoration",
  "text-decoration-color",
  "text-decoration-line",
  "text-decoration-style",
  "text-transform",
  "text-underline-offset",
]);

const PART_OF_SELECTOR = String.raw`(?:\.[A-Za-z_][A-Za-z0-9_-]*)+(?::(?:hover|focus|focus-visible|active|disabled|checked|first-child|last-child))*`;
const SELECTOR_VISUAL = new RegExp(
  `^${PART_OF_SELECTOR}(?:(?:\\s+|\\s*>\\s*)${PART_OF_SELECTOR})*$`,
);
const SAFE_CSS_VALUE = /^[#A-Za-z0-9_.,%() "'/+\-]+$/;

const FUNCTIONS_ALLOWED = new Set(["rgb", "rgba", "hsl", "hsla", "var", "calc", "min", "max", "clamp"]);
const FUNCTION_CALL = /([A-Za-z0-9_-]*)\s*\(/g;
const CHARACTERS_NOT_ALLOWED = /[\\<\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

type CssResult = {
  readonly css: string | null;
  readonly erro: string | null;
  readonly regras: number;
  readonly declaracoes: number;
};

export type ValidacaoCssPersonalizado = CssResult;

function onlyFunctionsAllowed(value: string): boolean {
  for (const [, name = ""] of value.matchAll(FUNCTION_CALL)) {
    if (name !== "" && !FUNCTIONS_ALLOWED.has(name.toLowerCase())) return false;
  }
  return true;
}

function refuse(error: string): CssResult {
  return { css: null, erro: error, regras: 0, declaracoes: 0 };
}


export function validarCssPersonalizado(
  entry: string,
  scope: EscopoDoCssPersonalizado = "claro",
): CssResult {
  const source = entry.trim();
  if (!source) return { css: null, erro: null, regras: 0, declaracoes: 0 };
  if (new TextEncoder().encode(source).byteLength > CSS_PERSONALIZADO_MAX_BYTES) {
    return refuse("The CSS exceeded the 16 KB limit.");
  }
  if (CHARACTERS_NOT_ALLOWED.test(source)) {
    return refuse("Remove escapes, control characters and HTML signs (< or >).");
  }



  if (source.includes("/*")) {
    return refuse("Use only simple CSS rules; comments and @ directives aren't accepted.");
  }

  let root: Root;
  try {
    root = postcss.parse(source, { from: undefined });
  } catch {
    return refuse("The CSS has invalid syntax. Check braces, selectors and declarations.");
  }

  let rules = 0;
  let declarations = 0;
  let error: string | null = null;

  root.each((inValue) => {
    if (inValue.type !== "rule") {
      error = "Use only simple CSS rules; comments and @ directives aren't accepted.";
      return false;
    }
    rules += 1;
    if (rules > 100) {
      error = "The CSS can have at most 100 rules.";
      return false;
    }

    const selectors = inValue.selector.split(",").map((selector) => selector.trim());
    if (selectors.length === 0 || selectors.some((selector) => !SELECTOR_VISUAL.test(selector))) {
      error =
        "Use selectors made of classes, like .text-muted-foreground or .rounded-md:hover.";
      return false;
    }

    if (inValue.nodes.length === 0) {
      error = "Each rule needs at least one visual declaration.";
      return false;
    }
    for (const child of inValue.nodes) {
      if (child.type !== "decl") {
        error = "Nested rules and comments aren't accepted.";
        return false;
      }
      declarations += 1;
      if (declarations > 500) {
        error = "The CSS can have at most 500 declarations.";
        return false;
      }
      if (!PROPRIEDADES_VISUAIS.has(child.prop.toLowerCase())) {
        error = "That property isn't allowed; use only visual properties.";
        return false;
      }
      if (
        child.important ||
        !SAFE_CSS_VALUE.test(child.value) ||
        !onlyFunctionsAllowed(child.value)
      ) {
        error = "CSS value rejected. URLs, dynamic functions and !important aren't allowed.";
        return false;
      }
      if (child.value.length > 256) {
        error = "Each CSS value can have at most 256 characters.";
        return false;
      }
    }
    if (error !== null) return false;
  });

  if (error) return refuse(error);
  if (rules === 0) return refuse("Enter at least one CSS rule.");



  root.walkRules((rule) => {
    rule.selector = rule.selector
      .split(",")
      .map((selector) => `${SCOPE_PREFIX[scope]} ${selector.trim()}`)
      .join(", ");
  });

  return { css: root.toString(), erro: null, regras: rules, declaracoes: declarations };
}

type CacheCss = {
  readonly valor: string;
  readonly validacao: CssResult;
  readonly expiraEm: number;
};
type GlobalState = typeof globalThis & {
  __cssPersonalizadoDaInstalacao?: CacheCss;
  __cssPersonalizadoEscuroDaInstalacao?: CacheCss;
  __geracaoCssPersonalizadoDaInstalacao?: number;
};


async function readOfInstallation(
  key: string,
  scope: EscopoDoCssPersonalizado,
  slot: "__cssPersonalizadoDaInstalacao" | "__cssPersonalizadoEscuroDaInstalacao",
): Promise<CacheCss> {
  const global = globalThis as GlobalState;
  const current = global[slot];
  if (current && current.expiraEm > Date.now()) return current;

  const generation = global.__geracaoCssPersonalizadoDaInstalacao ?? 0;
  const { valor: value } = await valorDaInstalacao(key);
  const css = value ?? "";
  const read: CacheCss = {
    valor: css,
    validacao: validarCssPersonalizado(css, scope),
    expiraEm: Date.now() + TTL_MEMO_MS,
  };
  if ((global.__geracaoCssPersonalizadoDaInstalacao ?? 0) === generation) {
    global[slot] = read;
  }
  return read;
}


export async function cssPersonalizadoDaInstalacao(): Promise<string> {
  return (await readOfInstallation(CHAVE_CSS_PERSONALIZADO, "claro", "__cssPersonalizadoDaInstalacao"))
    .valor;
}


export async function validacaoDoCssDaInstalacao(): Promise<CssResult> {
  return (await readOfInstallation(CHAVE_CSS_PERSONALIZADO, "claro", "__cssPersonalizadoDaInstalacao"))
    .validacao;
}


export async function cssPersonalizadoEscuroDaInstalacao(): Promise<string> {
  return (
    await readOfInstallation(
      CHAVE_CSS_PERSONALIZADO_ESCURO,
      "escuro",
      "__cssPersonalizadoEscuroDaInstalacao",
    )
  ).valor;
}


export async function validacaoDoCssEscuroDaInstalacao(): Promise<CssResult> {
  return (
    await readOfInstallation(
      CHAVE_CSS_PERSONALIZADO_ESCURO,
      "escuro",
      "__cssPersonalizadoEscuroDaInstalacao",
    )
  ).validacao;
}

export function invalidarCssPersonalizadoDaInstalacao(): void {
  const global = globalThis as GlobalState;
  global.__geracaoCssPersonalizadoDaInstalacao =
    (global.__geracaoCssPersonalizadoDaInstalacao ?? 0) + 1;
  delete global.__cssPersonalizadoDaInstalacao;
  delete global.__cssPersonalizadoEscuroDaInstalacao;
}
