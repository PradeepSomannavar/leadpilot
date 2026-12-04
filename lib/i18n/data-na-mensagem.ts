
import { partsInTimeZone } from "@/lib/agenda/fuso";
import { fusoUtilizavel } from "@/lib/tempo/fusos";

import { IDIOMA_PADRAO } from "./idiomas";
import { REGISTRO_DE_IDIOMAS } from "./registro";
import { MODIFICADOR_DE_DATA } from "@/lib/texto/modificador-da-variavel";


export interface OpcoesDaData {

  idioma: string;

  fuso: string;
}

type Field = "dia" | "mes" | "ano";

interface DateOrder {
  ordem: Field[];
  separador: string;
}


const ORDERS = new Map<string, DateOrder>();
const SAMPLE = new Date(Date.UTC(2001, 1, 3));


function tagOfLanguage(raw: string | null | undefined): string {
  const candidate = (raw ?? "").trim();
  const primary = candidate.toLowerCase().split("-")[0] ?? "";

  const known =
    primary !== "" &&
    REGISTRO_DE_IDIOMAS.some((language) =>
      (language.subtagsDoNavegador as readonly string[]).includes(primary),
    );
  return known ? candidate : IDIOMA_PADRAO;
}

function orderOfLanguage(tag: string): DateOrder {
  const stored = ORDERS.get(tag);
  if (stored) return stored;

  const parts = new Intl.DateTimeFormat(tag, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  }).formatToParts(SAMPLE);

  const order: Field[] = [];
  for (const part of parts) {
    if (part.type === "day") order.push("dia");
    else if (part.type === "month") order.push("mes");
    else if (part.type === "year") order.push("ano");
  }
  const separator = parts.find((partLocal) => partLocal.type === "literal")?.value.trim() || "/";


  const measured: DateOrder =
    order.length === 3 ? { ordem: order, separador: separator } : { ordem: ["dia", "mes", "ano"], separador: "/" };
  ORDERS.set(tag, measured);
  return measured;
}

const TOKEN_OF_FIELD: Record<string, Field> = {
  dd: "dia",
  mm: "mes",
  aaaa: "ano",
  yyyy: "ano",
};


const FORMAT_EXPLICIT = /^(dd|mm|aaaa|yyyy)([/.-])(dd|mm|aaaa|yyyy)\2(dd|mm|aaaa|yyyy)$/i;

function orderOfFormatExplicit(rawLocal: string): DateOrder | null {
  const matched = FORMAT_EXPLICIT.exec(rawLocal.trim());
  if (!matched) return null;
  const orderLocal = [matched[1]!, matched[3]!, matched[4]!].map((token) => TOKEN_OF_FIELD[token.toLowerCase()]!);

  if (new Set(orderLocal).size !== 3) return null;
  return { ordem: orderLocal, separador: matched[2]! };
}

const TWO_DIGITS = (n: number): string => String(n).padStart(2, "0");

function build(yearLocal: number, monthLocal: number, dayLocal: number, format: DateOrder): string {
  const values: Record<Field, string> = {
    dia: TWO_DIGITS(dayLocal),
    mes: TWO_DIGITS(monthLocal),
    ano: String(yearLocal).padStart(4, "0"),
  };
  return format.ordem.map((field) => values[field]).join(format.separador);
}

const ONLY_DATA = /^(\d{4})-(\d{2})-(\d{2})$/;
const WITH_TIME =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;

function daysInMonth(yearLocal2: number, monthLocal2: number): number {
  return new Date(Date.UTC(yearLocal2, monthLocal2, 0)).getUTCDate();
}

function dataValid(yearLocal3: number, monthLocal3: number, dayLocal2: number): boolean {
  return monthLocal3 >= 1 && monthLocal3 <= 12 && dayLocal2 >= 1 && dayLocal2 <= daysInMonth(yearLocal3, monthLocal3);
}


function partsFromDataIso(valueLocal: string, timeZoneLocal: string): { ano: number; mes: number; dia: number } | null {
  const text = valueLocal.trim();

  const onlyData = ONLY_DATA.exec(text);
  if (onlyData) {
    const [yearLocal4, monthLocal4, dayLocal3] = [Number(onlyData[1]), Number(onlyData[2]), Number(onlyData[3])];
    return dataValid(yearLocal4, monthLocal4, dayLocal3) ? { ano: yearLocal4, mes: monthLocal4, dia: dayLocal3 } : null;
  }

  const withTime = WITH_TIME.exec(text);
  if (!withTime) return null;
  const [yearLocal5, monthLocal5, dayLocal4] = [Number(withTime[1]), Number(withTime[2]), Number(withTime[3])];
  if (!dataValid(yearLocal5, monthLocal5, dayLocal4)) return null;

  const offset = withTime[7];


  if (!offset) return { ano: yearLocal5, mes: monthLocal5, dia: dayLocal4 };

  const instant = new Date(text.replace(" ", "T").replace(/([+-]\d{2})$/, "$1:00"));
  if (Number.isNaN(instant.getTime())) return { ano: yearLocal5, mes: monthLocal5, dia: dayLocal4 };
  const inTimeZone = partsInTimeZone(instant, fusoUtilizavel(timeZoneLocal));
  return { ano: inTimeZone.ano, mes: inTimeZone.mes, dia: inTimeZone.dia };
}


export function formatarValorComModificadorDeData(
  valueLocal2: string,
  modifier: string,
  options: OpcoesDaData,
): string {
  if (!modifier.toLowerCase().startsWith(MODIFICADOR_DE_DATA)) return valueLocal2;

  const twoPoints = modifier.indexOf(":");
  const formatLocal =
    twoPoints < 0
      ? orderOfLanguage(tagOfLanguage(options.idioma))
      : orderOfFormatExplicit(modifier.slice(twoPoints + 1));
  if (!formatLocal) return valueLocal2;

  const partsLocal = partsFromDataIso(valueLocal2, options.fuso);
  if (!partsLocal) return valueLocal2;

  return build(partsLocal.ano, partsLocal.mes, partsLocal.dia, formatLocal);
}
