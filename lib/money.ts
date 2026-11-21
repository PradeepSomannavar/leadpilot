/** Conversão de valor digitado (na moeda da ORGANIZAÇÃO) para centavos. */
export function parseReaisToCents(input: string, moeda: string = MOEDA_PADRAO): number | null {
  const raw = input.trim();
  if (raw.length === 0) return null;
  if (!/^[\d.,\s]+$/.test(raw)) return null;

  const s = raw.replace(/\s/g, "");
  const { decimal: decimalDaMoeda, grupo: grupoDaMoeda } = separadoresDaMoeda(moeda);
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");

  /** O papel de um sinal SOLITÁRIO vem da moeda: */
  const papelDoSinal = (sinal: "," | "."): "decimal" | "grupo" | "semRegra" =>
    sinal === decimalDaMoeda ? "decimal" : sinal === grupoDaMoeda ? "grupo" : "semRegra";

  let decimalSep = "";
  if (lastComma >= 0 && lastDot >= 0) {
    // Os dois presentes: o que vem por último é o decimal (pt-BR ou en).
    decimalSep = lastComma > lastDot ? "," : ".";
  } else if (lastComma >= 0 || lastDot >= 0) {
    const sinal: "," | "." = lastComma >= 0 ? "," : ".";
    const pos = lastComma >= 0 ? lastComma : lastDot;
    const digitosDepois = s.length - pos - 1;
    // Sinal que aparece MAIS DE UMA VEZ nunca é o decimal (só há um decimal):
    // `1.234.567` em dólar é milhar, não 1.234,57.
    const papel = s.indexOf(sinal) !== pos ? "grupo" : papelDoSinal(sinal);
    if (papel === "grupo") {
      // O grupo de milhar tem sempre 3 dígitos; fora disso a leitura que
      // sobra é a decimal (o "1,30" em dólar, que não é grupo em lugar algum).
      decimalSep = digitosDepois === 3 ? "" : sinal;
    } else if (papel === "decimal") {
      decimalSep = sinal;
    } else {
      decimalSep = sinal === "," ? "," : digitosDepois === 3 ? "" : ".";
    }
  }

  let normalized: string;
  if (decimalSep === "") {
    normalized = s.replace(/[.,]/g, "");
  } else {
    const cut = decimalSep === "," ? lastComma : lastDot;
    const inteiro = s.slice(0, cut).replace(/[.,]/g, "");
    const frac = s.slice(cut + 1);
    if (!/^\d*$/.test(frac)) return null;
    normalized = `${inteiro || "0"}.${frac}`;
  }

  const n = Number(normalized);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100);
}

/** Centavos → "R$ 249,90". Para eco na tela do que foi entendido. */
export function formatCentsBRL(cents: number): string {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

/**
 * Centavos de DÓLAR → "US$ 249,90". Para todo número que sai de
 * `llm_calls.cost_cents` / `ai_invocations.cost_cents`.
 */
export function formatCentsUSD(cents: number): string {
  return ((cents ?? 0) / 100).toLocaleString("pt-BR", { style: "currency", currency: "USD" });
}

/**
 * Centavos → o preço escrito na convenção da MOEDA. `formatCents(24990, "MXN")`
 * devolve `$249.90`.
 */
const formatadores = new Map<string, Intl.NumberFormat>();

/**
 * Moeda cujo código ISO não começa por um país. `EU` maximiza para `en-EU`, e
 * `en-EU` escreve `€249.90` — ponto decimal e símbolo na frente, a convenção da …
 */
const LOCALE_DA_MOEDA_SEM_PAIS: Readonly<Record<string, string>> = {
  EUR: "pt-PT",
  // PYG tem país, mas a maximização responde o idioma ERRADO para dinheiro:
  PYG: "es-PY",
};

function localeDaMoeda(moeda: string): string {
  let locale = LOCALE_DA_MOEDA_SEM_PAIS[moeda] ?? "en-US";
  if (!LOCALE_DA_MOEDA_SEM_PAIS[moeda]) {
    try {
      const provavel = new Intl.Locale(`und-${moeda.slice(0, 2)}`).maximize();
      const tag = `${provavel.language}-${provavel.region}`;
      if (Intl.NumberFormat.supportedLocalesOf(tag).length > 0) locale = tag;
    } catch {
      // Região que o ICU não conhece: fica o padrão.
    }
  }
  return locale;
}

function formatadorDa(moeda: string): Intl.NumberFormat {
  const cacheado = formatadores.get(moeda);
  if (cacheado) return cacheado;

  const novo = new Intl.NumberFormat(localeDaMoeda(moeda), { style: "currency", currency: moeda });
  formatadores.set(moeda, novo);
  return novo;
}

const formatadoresSemCentavos = new Map<string, Intl.NumberFormat>();

function formatadorSemCentavosDa(moeda: string): Intl.NumberFormat {
  const cacheado = formatadoresSemCentavos.get(moeda);
  if (cacheado) return cacheado;
  const novo = new Intl.NumberFormat(localeDaMoeda(moeda), {
    style: "currency",
    currency: moeda,
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
  formatadoresSemCentavos.set(moeda, novo);
  return novo;
}

/**
 * Quantas casas decimais a moeda tem — a régua de `_cents` de `formatCents`
 * (unidades menores).
 */
function casasDaMoeda(moeda: string): number {
  try {
    return formatadorDa(moeda).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

/**
 * Os dois sinais que a MOEDA usa — o decimal e o de milhar —, tirados do MESMO
 * formatador que escreve o preço (`formatadorDa`), para ler e escrever nunca …
 */
const separadoresPorMoeda = new Map<string, { decimal: string; grupo: string }>();

function separadoresDaMoeda(moeda: string): { decimal: string; grupo: string } {
  const cacheado = separadoresPorMoeda.get(moeda);
  if (cacheado) return cacheado;

  let par: { decimal: string; grupo: string };
  try {
    const partes = formatadorDa(moeda).formatToParts(12345.6);
    const grupo = partes.find((p) => p.type === "group")?.value ?? ",";
    par = {
      grupo,
      decimal: partes.find((p) => p.type === "decimal")?.value ?? (grupo === "," ? "." : ","),
    };
  } catch {
    // Código malformado (o `Intl` lança): quem decide é o padrão. O `if` corta
    // a recursão infinita se o próprio padrão for um código que o ICU recusa.
    par = moeda === MOEDA_PADRAO ? { decimal: ",", grupo: "." } : separadoresDaMoeda(MOEDA_PADRAO);
  }
  separadoresPorMoeda.set(moeda, par);
  return par;
}

/**
 * ⚠️ `formatCents` é EXPORTADA e roda em client component (a lista de
 * produtos).
 */
export function formatCents(cents: number, moeda: string): string {
  const valor = (cents ?? 0) / 100;
  try {
    const nf = formatadorDa(moeda);
    // O tipo do `Intl` deixa o campo opcional; 2 é o que a esmagadora maioria
    // das moedas usa e é o que o código fazia em duro antes desta função existir.
    const casas = nf.resolvedOptions().maximumFractionDigits ?? 2;
    return nf.format((cents ?? 0) / 10 ** casas);
  } catch {
    // Moeda que o `Intl` recusa: mostra o número certo em vez de travar a
    // tela. Sem `style:
    return `${moeda || "?"} ${valor.toFixed(2)}`;
  }
}

/** O VALOR DE UM NEGÓCIO (`crm_leads.value_cents`), escrito na moeda dele. */
export function formatValorDoNegocio(
  valueCents: number,
  moeda: string,
  opcoes: { semCentavos?: boolean } = {},
): string {
  const valor = (valueCents ?? 0) / 100;
  try {
    if (opcoes.semCentavos) return formatadorSemCentavosDa(moeda).format(valor);
    // Da régua do negócio (×100) para a de `formatCents` (unidades menores).
    return formatCents(Math.round((valueCents ?? 0) / 10 ** (2 - casasDaMoeda(moeda))), moeda);
  } catch {
    return `${moeda || "?"} ${valor.toFixed(opcoes.semCentavos ? 0 : 2)}`;
  }
}

/** SOMA POR MOEDA — cada moeda no seu balde, nunca uma soma entre elas (#1531). */
export function somaPorMoeda<T>(
  itens: readonly T[],
  cents: (item: T) => number | null | undefined,
  moeda: (item: T) => string,
): Map<string, number> {
  const soma = new Map<string, number>();
  for (const item of itens) {
    const valor = cents(item);
    if (valor == null) continue;
    const m = moeda(item);
    soma.set(m, (soma.get(m) ?? 0) + valor);
  }
  return soma;
}

/** Escreve uma soma por moeda como texto: `"R$ 5.000,00 + 5000,00 €"`. */
export function formatSomaPorMoeda(
  soma: ReadonlyMap<string, number>,
  formatar: (cents: number, moeda: string) => string,
  opcoes: { primeira?: string } = {},
): string {
  const moedas = [...soma.keys()].sort((a, b) =>
    a === opcoes.primeira ? -1 : b === opcoes.primeira ? 1 : a.localeCompare(b),
  );
  // `simboloDaMoeda` lança para código malformado; aí o próprio código é o
  // símbolo — é o que `formatCents` escreve nesse caso.
  const simbolo = (moeda: string) => {
    try {
      return simboloDaMoeda(moeda);
    } catch {
      return moeda;
    }
  };
  const simbolos = moedas.map(simbolo);
  return moedas
    .map((moeda) => {
      const texto = formatar(soma.get(moeda) ?? 0, moeda);
      const s = simbolo(moeda);
      const repetido = simbolos.filter((outro) => outro === s).length > 1;
      return repetido ? `${texto} ${moeda}` : texto;
    })
    .join(" + ");
}

/** As moedas que o produto SERVE — e servir quer dizer três coisas juntas: */
export const MOEDAS_SERVIDAS = ["AOA", "BRL", "EUR", "MXN", "USD"] as const;
export type MoedaServida = (typeof MOEDAS_SERVIDAS)[number];

/** O que o `default` da coluna grava quando ninguém escolheu. */
export const MOEDA_PADRAO: MoedaServida = "BRL";

/** A moeda guardada, se o produto souber servi-la — senão, o padrão. */
export function moedaServidaOu(bruta: string | null | undefined): MoedaServida {
  return (MOEDAS_SERVIDAS as readonly string[]).includes(bruta ?? "")
    ? (bruta as MoedaServida)
    : MOEDA_PADRAO;
}

/**
 * O símbolo da moeda — "R$", "$" —, tirado do mesmo formatador que escreve o
 * preço, para o rótulo do seletor não precisar de tradução.
 */
export function simboloDaMoeda(moeda: string): string {
  const partes = formatadorDa(moeda).formatToParts(0);
  return partes.find((p) => p.type === "currency")?.value ?? moeda;
}
