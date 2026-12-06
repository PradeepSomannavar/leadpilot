export function parseCurrencyToCents(input: string, currencyLocal: string = DEFAULT_CURRENCY): number | null {
  const raw = input.trim();
  if (raw.length === 0) return null;
  if (!/^[\d.,\s]+$/.test(raw)) return null;

  const s = raw.replace(/\s/g, "");
  const { decimal: decimalOfCurrency, grupo: groupOfCurrency } = separatorsOfCurrency(currencyLocal);
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");

  const roleOfSignal = (signal: "," | "."): "decimal" | "grupo" | "semRegra" =>
    signal === decimalOfCurrency ? "decimal" : signal === groupOfCurrency ? "grupo" : "semRegra";

  let decimalSep = "";
  if (lastComma >= 0 && lastDot >= 0) {
    decimalSep = lastComma > lastDot ? "," : ".";
  } else if (lastComma >= 0 || lastDot >= 0) {
    const signalLocal: "," | "." = lastComma >= 0 ? "," : ".";
    const post = lastComma >= 0 ? lastComma : lastDot;
    const digitsAfter = s.length - post - 1;
    const role = s.indexOf(signalLocal) !== post ? "grupo" : roleOfSignal(signalLocal);
    if (role === "grupo") {
      decimalSep = digitsAfter === 3 ? "" : signalLocal;
    } else if (role === "decimal") {
      decimalSep = signalLocal;
    } else {
      decimalSep = signalLocal === "," ? "," : digitsAfter === 3 ? "" : ".";
    }
  }

  let normalized: string;
  if (decimalSep === "") {
    normalized = s.replace(/[.,]/g, "");
  } else {
    const cut = decimalSep === "," ? lastComma : lastDot;
    const whole = s.slice(0, cut).replace(/[.,]/g, "");
    const frac = s.slice(cut + 1);
    if (!/^\d*$/.test(frac)) return null;
    normalized = `${whole || "0"}.${frac}`;
  }

  const n = Number(normalized);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100);
}

export function formatCentsBRL(cents: number): string {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function formatCentsUSD(cents: number): string {
  return ((cents ?? 0) / 100).toLocaleString("pt-BR", { style: "currency", currency: "USD" });
}

const formatters = new Map<string, Intl.NumberFormat>();

const LOCALE_OF_CURRENCY_WITHOUT_COUNTRY: Readonly<Record<string, string>> = {
  EUR: "pt-PT",
  PYG: "es-PY",
};

function localeOfCurrency(currencyLocal2: string): string {
  let locale = LOCALE_OF_CURRENCY_WITHOUT_COUNTRY[currencyLocal2] ?? "en-US";
  if (!LOCALE_OF_CURRENCY_WITHOUT_COUNTRY[currencyLocal2]) {
    try {
      const likely = new Intl.Locale(`und-${currencyLocal2.slice(0, 2)}`).maximize();
      const tag = `${likely.language}-${likely.region}`;
      if (Intl.NumberFormat.supportedLocalesOf(tag).length > 0) locale = tag;
    } catch {
      // Região que o ICU não conhece: fica o padrão.
    }
  }
  return locale;
}

function formatterOf(currencyLocal3: string): Intl.NumberFormat {
  const cached = formatters.get(currencyLocal3);
  if (cached) return cached;

  const newLocal = new Intl.NumberFormat(localeOfCurrency(currencyLocal3), { style: "currency", currency: currencyLocal3 });
  formatters.set(currencyLocal3, newLocal);
  return newLocal;
}

const formattersWithoutCents = new Map<string, Intl.NumberFormat>();

function formatterWithoutCentsOf(currencyLocal4: string): Intl.NumberFormat {
  const cachedLocal = formattersWithoutCents.get(currencyLocal4);
  if (cachedLocal) return cachedLocal;
  const newLocal2 = new Intl.NumberFormat(localeOfCurrency(currencyLocal4), {
    style: "currency",
    currency: currencyLocal4,
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
  formattersWithoutCents.set(currencyLocal4, newLocal2);
  return newLocal2;
}

function digitsOfCurrency(currencyLocal5: string): number {
  try {
    return formatterOf(currencyLocal5).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

const separatorsByCurrency = new Map<string, { decimal: string; grupo: string }>();

function separatorsOfCurrency(currencyLocal6: string): { decimal: string; grupo: string } {
  const cachedLocal2 = separatorsByCurrency.get(currencyLocal6);
  if (cachedLocal2) return cachedLocal2;

  let pair: { decimal: string; grupo: string };
  try {
    const parts = formatterOf(currencyLocal6).formatToParts(12345.6);
    const group = parts.find((p) => p.type === "group")?.value ?? ",";
    pair = {
      grupo: group,
      decimal: parts.find((p) => p.type === "decimal")?.value ?? (group === "," ? "." : ","),
    };
  } catch {
    pair = currencyLocal6 === DEFAULT_CURRENCY ? { decimal: ",", grupo: "." } : separatorsOfCurrency(DEFAULT_CURRENCY);
  }
  separatorsByCurrency.set(currencyLocal6, pair);
  return pair;
}

export function formatCents(cents: number, currencyLocal7: string): string {
  const valueLocal = (cents ?? 0) / 100;
  try {
    const nf = formatterOf(currencyLocal7);
    const digits = nf.resolvedOptions().maximumFractionDigits ?? 2;
    return nf.format((cents ?? 0) / 10 ** digits);
  } catch {
    return `${currencyLocal7 || "?"} ${valueLocal.toFixed(2)}`;
  }
}

export function formatDealValue(
  valueCents: number,
  currencyLocal8: string,
  options: { semCentavos?: boolean } = {},
): string {
  const valueLocal2 = (valueCents ?? 0) / 100;
  try {
    if (options.semCentavos) return formatterWithoutCentsOf(currencyLocal8).format(valueLocal2);
    return formatCents(Math.round((valueCents ?? 0) / 10 ** (2 - digitsOfCurrency(currencyLocal8))), currencyLocal8);
  } catch {
    return `${currencyLocal8 || "?"} ${valueLocal2.toFixed(options.semCentavos ? 0 : 2)}`;
  }
}

export function sumByCurrency<T>(
  items: readonly T[],
  cents: (item: T) => number | null | undefined,
  currencyLocal9: (item: T) => string,
): Map<string, number> {
  const sum = new Map<string, number>();
  for (const item of items) {
    const valueLocal3 = cents(item);
    if (valueLocal3 == null) continue;
    const m = currencyLocal9(item);
    sum.set(m, (sum.get(m) ?? 0) + valueLocal3);
  }
  return sum;
}

export function formatSumByCurrency(
  sumLocal: ReadonlyMap<string, number>,
  formatLocal: (cents: number, currencyLocal10: string) => string,
  optionsLocal: { primeira?: string } = {},
): string {
  const currencies = [...sumLocal.keys()].sort((a, b) =>
    a === optionsLocal.primeira ? -1 : b === optionsLocal.primeira ? 1 : a.localeCompare(b),
  );
  const symbol = (currencyLocal11: string) => {
    try {
      return currencySymbol(currencyLocal11);
    } catch {
      return currencyLocal11;
    }
  };
  const symbols = currencies.map(symbol);
  return currencies
    .map((currencyLocal12) => {
      const text = formatLocal(sumLocal.get(currencyLocal12) ?? 0, currencyLocal12);
      const s = symbol(currencyLocal12);
      const repeated = symbols.filter((other) => other === s).length > 1;
      return repeated ? `${text} ${currencyLocal12}` : text;
    })
    .join(" + ");
}

export const SUPPORTED_CURRENCIES = ["AOA", "BRL", "EUR", "MXN", "USD"] as const;
export type SupportedCurrency = (typeof SUPPORTED_CURRENCIES)[number];

export const DEFAULT_CURRENCY: SupportedCurrency = "BRL";

export function supportedCurrencyOr(rawLocal: string | null | undefined): SupportedCurrency {
  return (SUPPORTED_CURRENCIES as readonly string[]).includes(rawLocal ?? "")
    ? (rawLocal as SupportedCurrency)
    : DEFAULT_CURRENCY;
}

export function currencySymbol(currencyLocal13: string): string {
  const partsLocal = formatterOf(currencyLocal13).formatToParts(0);
  return partsLocal.find((p) => p.type === "currency")?.value ?? currencyLocal13;
}
