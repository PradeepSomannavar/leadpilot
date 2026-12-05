
import { ROW_LIMIT, DEFAULT_GRID_LIMIT } from "./limites";
import type { FilterOperator, ReadRequest } from "./types";

export const DEFAULT_LIMIT = DEFAULT_GRID_LIMIT;


export const MAX_TEXT_LENGTH = 20_000;

export class InvalidReadError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "LeituraInvalidaError";
  }
}

export interface SqlSyntax {

  quotar(nameLocal: string): string;

  marcador(values: unknown[], value: unknown): string;

  escaparLike(valueLocal: string): string;

  comparaTexto(columnQuoted: string, markerOfDefault: string): string;
}

export const POSTGRES_SYNTAX: SqlSyntax = {
  quotar: (nameLocal2) => `"${nameLocal2.replace(/"/g, '""')}"`,
  marcador: (values, valueLocal2) => {
    values.push(valueLocal2);
    return `$${values.length}`;
  },
  escaparLike: (valueLocal3) => valueLocal3.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_"),
  comparaTexto: (coluna, marker) =>
    `replace(lower(cast(${coluna} as text)), ' ', '') like ${marker} escape '\\'`,
};

export const MYSQL_SYNTAX: SqlSyntax = {
  quotar: (nameLocal3) => `\`${nameLocal3.replace(/`/g, "``")}\``,
  marcador: (values, valueLocal4) => {
    values.push(valueLocal4);
    return "?";
  },


  escaparLike: (valueLocal5) => valueLocal5.replace(/!/g, "!!").replace(/%/g, "!%").replace(/_/g, "!_"),
  comparaTexto: (coluna, markerLocal) =>
    `replace(lower(cast(${coluna} as char)), ' ', '') like ${markerLocal} escape '!'`,
};

function requireColumn(coluna: string, allowed: ReadonlySet<string>): void {
  if (!allowed.has(coluna)) {
    throw new InvalidReadError(`coluna_inexistente:${coluna}`);
  }
}


function filterClause(
  syntax: SqlSyntax,
  operator: FilterOperator,
  columnQuotedLocal: string,
  valueLocal6: unknown,
  values: unknown[],
): string {
  const placeholder = (v: unknown): string => syntax.marcador(values, v);

  switch (operator) {
    case "eq":
      return valueLocal6 === null || valueLocal6 === undefined
        ? `${columnQuotedLocal} is null`
        : `${columnQuotedLocal} = ${placeholder(valueLocal6)}`;
    case "ne":
      return valueLocal6 === null || valueLocal6 === undefined
        ? `${columnQuotedLocal} is not null`
        : `${columnQuotedLocal} <> ${placeholder(valueLocal6)}`;
    case "gt":
      return `${columnQuotedLocal} > ${placeholder(valueLocal6)}`;
    case "gte":
      return `${columnQuotedLocal} >= ${placeholder(valueLocal6)}`;
    case "lt":
      return `${columnQuotedLocal} < ${placeholder(valueLocal6)}`;
    case "lte":
      return `${columnQuotedLocal} <= ${placeholder(valueLocal6)}`;
    case "contem": {


      const target = syntax.escaparLike(String(valueLocal6).toLowerCase().replace(/\s+/g, ""));
      return syntax.comparaTexto(columnQuotedLocal, placeholder(`%${target}%`));
    }
    case "comeca_com": {
      const targetLocal = syntax.escaparLike(String(valueLocal6).toLowerCase().replace(/\s+/g, ""));
      return syntax.comparaTexto(columnQuotedLocal, placeholder(`${targetLocal}%`));
    }
    case "in": {
      if (!Array.isArray(valueLocal6)) throw new InvalidReadError("in_exige_array");
      if (valueLocal6.length === 0) return "false";
      const placeholders = valueLocal6.map((v) => placeholder(v));
      return `${columnQuotedLocal} in (${placeholders.join(", ")})`;
    }
    case "nulo":
      return `${columnQuotedLocal} is null`;
    case "nao_nulo":
      return `${columnQuotedLocal} is not null`;
    default: {
      const exhaustive: never = operator;
      throw new InvalidReadError(`operador_desconhecido:${String(exhaustive)}`);
    }
  }
}

export interface BuiltQuery {
  text: string;
  values: unknown[];
  limite: number;
  offset: number;
}


export function buildQueryWith(
  syntaxLocal: SqlSyntax,
  request: ReadRequest,
  allowedLocal: ReadonlySet<string>,
  options: { limiteMax?: number } = {},
): BuiltQuery {
  if (!request.schema || !request.tabela) {
    throw new InvalidReadError("tabela_obrigatoria");
  }

  const columns = [...new Set(request.colunas)];
  for (const c of columns) requireColumn(c, allowedLocal);

  const values: unknown[] = [];
  const clauses: string[] = [];
  for (const filter of request.filtros) {
    requireColumn(filter.coluna, allowedLocal);
    clauses.push(filterClause(syntaxLocal, filter.operador, syntaxLocal.quotar(filter.coluna), filter.valor, values));
  }

  let order = "";
  if (request.ordem) {
    requireColumn(request.ordem.coluna, allowedLocal);
    order = ` order by ${syntaxLocal.quotar(request.ordem.coluna)} ${request.ordem.desc ? "desc" : "asc"}`;
  }



  const capFromConnection = Math.floor(options.limiteMax ?? ROW_LIMIT.maximo);
  const cap = Math.min(
    ROW_LIMIT.maximo,
    Number.isFinite(capFromConnection) && capFromConnection > 0 ? capFromConnection : ROW_LIMIT.maximo,
  );
  const limit = Math.min(cap, Math.max(1, Math.floor(request.limite) || DEFAULT_LIMIT));
  const offset = Math.max(0, Math.floor(request.offset) || 0);
  const projection = columns.length > 0 ? columns.map((c) => syntaxLocal.quotar(c)).join(", ") : "*";
  const onde = clauses.length > 0 ? ` where ${clauses.join(" and ")}` : "";

  const text =
    `select ${projection} from ${syntaxLocal.quotar(request.schema)}.${syntaxLocal.quotar(request.tabela)}` +
    `${onde}${order} limit ${limit} offset ${offset}`;

  return { text, values, limite: limit, offset };
}


export function serializeValue(v: unknown, binaryPrefix: string): unknown {
  if (v === null || v === undefined) return null;
  if (typeof v === "bigint") return v.toString();
  if (v instanceof Date) return v.toISOString();
  if (Buffer.isBuffer(v) || v instanceof Uint8Array) return `${binaryPrefix}${Buffer.from(v).toString("hex")}`;
  if (typeof v === "string" && v.length > MAX_TEXT_LENGTH) {
    return `${v.slice(0, MAX_TEXT_LENGTH)}…(truncado, ${v.length} chars)`;
  }
  return v;
}

export function serializeRow(row: Record<string, unknown>, binaryPrefixLocal: string): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) output[k] = serializeValue(v, binaryPrefixLocal);
  return output;
}
