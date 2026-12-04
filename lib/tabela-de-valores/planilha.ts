import type { SheetMatrix } from "@/lib/planilha/ler-arquivo";
import type {
  LeituraDaTabelaDeValores,
  LinhaDaTabela,
  LinhaRecusada,
  MotivoDeRecusa,
} from "@/lib/tabela-de-valores/tipos";
import {
  TEXTO_DO_MOTIVO,
  TABELA_MAX_LINHAS,
} from "@/lib/tabela-de-valores/tipos";


type Field =
  | "codigo"
  | "descricao"
  | "unidade"
  | "observacao"
  | "us_partida"
  | "us_limite"
  | "brl_partida"
  | "brl_limite";

const MAX_CENTS = 100_000_000_000_000;

function normalizeLocal(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const WORDS_US = new Set(["us", "usd", "dolar", "dolares", "dollar", "dollars"]);
const WORDS_BRL = new Set(["brl", "r", "real", "reais"]);

export function campoDoCabecalho(title: string): Field | null {
  const words = normalizeLocal(title).split(" ").filter(Boolean);
  if (words.length === 0) return null;
  const together = words.join(" ");

  if (/\b(codigo|cod|code)\b/.test(together)) return "codigo";
  if (/\b(descricao|descripcion|description|procedimento|procedimiento|item)\b/.test(together))
    return "descricao";
  if (/\b(unidade|unit)\b/.test(together)) return "unidade";
  if (/\b(observacao|observacoes|observacion|observaciones|obs|nota|notas|note|notes)\b/.test(together))
    return "observacao";

  const currency = words.some((p) => WORDS_US.has(p))
    ? "us"
    : words.some((p) => WORDS_BRL.has(p))
      ? "brl"
      : null;
  const endpoint = /\b(limite|maximo|max|teto|final)\b/.test(together)
    ? "limite"
    : /\b(partida|inicial|minimo|min|piso|padrao)\b/.test(together)
      ? "partida"
      : null;

  if (!endpoint) return null;
  return `${currency ?? "brl"}_${endpoint}` as Field;
}

export function centavosDe(raw: string): number | null {
  let t = raw.replace(/\u00a0/g, " ").trim();
  if (!t) return null;
  t = t
    .replace(/^(us\$|u\$s|r\$|usd|brl)\s*/i, "")
    .replace(/\s*(us\$|u\$s|r\$|usd|brl)$/i, "")
    .replace(/\s+/g, "");
  if (!/^[\d.,]+$/.test(t)) return null;

  const hasPoint = t.includes(".");
  const hasComma = t.includes(",");
  let decimal: "." | "," | null = null;
  if (hasPoint && hasComma) {
    decimal = t.lastIndexOf(",") > t.lastIndexOf(".") ? "," : ".";
  } else if (hasComma) {
    decimal = ",";
  } else if (hasPoint) {
    const parts = t.split(".");
    decimal = parts.length === 2 && parts[1]!.length === 3 ? null : ".";
  }

  let clean: string;
  if (decimal === ",") clean = t.replace(/\./g, "").replace(",", ".");
  else if (decimal === ".") clean = t.replace(/,/g, "");
  else clean = t.replace(/[.,]/g, "");

  const m = /^(\d+)(?:\.(\d{1,4}))?$/.exec(clean);
  if (!m) return null;
  const whole = Number(m[1]);
  if (!Number.isSafeInteger(whole) || whole > MAX_CENTS) return null;
  const fraction = (m[2] ?? "").padEnd(4, "0").slice(0, 4);
  const cents =
    whole * 100 +
    Number(fraction.slice(0, 2)) +
    (Number(fraction.slice(2)) >= 50 ? 1 : 0);
  return cents > MAX_CENTS ? null : cents;
}

type ReadOk = LeituraDaTabelaDeValores;
type ReadWithError = { erro: string };

export function lerPlanilhaDaTabelaDeValores(sheet: SheetMatrix): ReadOk | ReadWithError {
  if (sheet.rows.length > TABELA_MAX_LINHAS) {
    return { erro: `At most ${TABELA_MAX_LINHAS} data rows per spreadsheet.` };
  }

  const columns = new Map<Field, number>();
  const columnsIgnored: string[] = [];
  sheet.headers.forEach((titleLocal, i) => {
    const field = campoDoCabecalho(titleLocal);
    if (field && !columns.has(field)) columns.set(field, i);
    else if (titleLocal.trim() !== "") columnsIgnored.push(titleLocal.trim());
  });

  if (!columns.has("codigo") || !columns.has("descricao")) {
    const found = sheet.headers.map((h) => h.trim()).filter(Boolean);
    return {
      erro:
        `The spreadsheet needs one column with the procedure's CODE and another with the DESCRIPTION. I found: ${found.join(", ") || "no column"}. Accepted headers: codigo/código/code and descricao/descripción/description/procedimento.`,
    };
  }
  const hasValue = (["us_partida", "us_limite", "brl_partida", "brl_limite"] as Field[]).some((c) =>
    columns.has(c),
  );
  if (!hasValue) {
    return {
      erro:
        "The spreadsheet has no value column. Use 'starting value' and 'limit value', in reais or in US (for example: 'starting value (R$)' and 'limit value (R$)').",
    };
  }

  const cell = (row: string[], fieldLocal: Field): string =>
    columns.has(fieldLocal) ? (row[columns.get(fieldLocal)!] ?? "").trim() : "";

  const items: LinhaDaTabela[] = [];
  const outside: LinhaRecusada[] = [];
  const codesSeenItems = new Map<string, number>();

  sheet.rows.forEach((rawLocal, i) => {
    const rowLocal = sheet.rowNumbers?.[i] ?? i + 2;
    if (rawLocal.every((c) => c.trim() === "")) return;

    const code = cell(rawLocal, "codigo").slice(0, 60);
    const description = cell(rawLocal, "descricao").replace(/\s+/g, " ").slice(0, 300);
    const reject = (codeOfReason: MotivoDeRecusa, detail?: string) => {
      outside.push({
        linha: rowLocal,
        codigo: codeOfReason,
        motivo: TEXTO_DO_MOTIVO[codeOfReason],
        ...(code ? { codigo_do_procedimento: code } : {}),
        ...(detail ? { detalhe: detail } : {}),
      });
    };

    if (code.length < 2) return reject("sem_codigo");
    if (description.length < 2) return reject("sem_descricao");

    const readItems: Partial<Record<Field, number | null>> = {};
    for (const fieldLocal2 of ["us_partida", "us_limite", "brl_partida", "brl_limite"] as const) {
      const rawLocal2 = cell(rawLocal, fieldLocal2);
      if (!rawLocal2) {
        readItems[fieldLocal2] = null;
        continue;
      }
      const cents = centavosDe(rawLocal2);
      if (cents === null) {
        return reject("valor_invalido", `${fieldLocal2.startsWith("us") ? "US" : "R$"}: "${rawLocal2}"`);
      }
      readItems[fieldLocal2] = cents;
    }
    const valueUsStartCents = readItems.us_partida ?? null;
    const valueUsLimitCents = readItems.us_limite ?? null;
    const valueBrlStartCents = readItems.brl_partida ?? null;
    const valueBrlLimitCents = readItems.brl_limite ?? null;

    if (valueUsStartCents === null && valueBrlStartCents === null) {
      return reject("sem_valor");
    }

    const currencyIncomplete =
      (valueUsStartCents === null) !== (valueUsLimitCents === null)
        ? "US"
        : (valueBrlStartCents === null) !== (valueBrlLimitCents === null)
          ? "R$"
          : null;
    if (currencyIncomplete) return reject("faixa_incompleta", currencyIncomplete);

    if (
      valueUsStartCents !== null &&
      valueUsLimitCents !== null &&
      valueUsLimitCents < valueUsStartCents
    )
      return reject("limite_menor_que_partida", "US");
    if (
      valueBrlStartCents !== null &&
      valueBrlLimitCents !== null &&
      valueBrlLimitCents < valueBrlStartCents
    )
      return reject("limite_menor_que_partida", "R$");

    const alreadySeen = codesSeenItems.get(code);
    if (alreadySeen !== undefined)
      return reject("repetido_na_planilha", `already on row ${alreadySeen}`);
    codesSeenItems.set(code, rowLocal);

    items.push({
      linha: rowLocal,
      item: {
        codigo: code,
        descricao: description,
        valor_us_partida_cents: valueUsStartCents,
        valor_us_limite_cents: valueUsLimitCents,
        valor_brl_partida_cents: valueBrlStartCents,
        valor_brl_limite_cents: valueBrlLimitCents,
        unidade: cell(rawLocal, "unidade").slice(0, 40) || null,
        observacao: cell(rawLocal, "observacao").slice(0, 500) || null,
      },
    });
  });

  return { itens: items, fora: outside, colunasIgnoradas: columnsIgnored };
}
