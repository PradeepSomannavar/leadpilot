
import { LIMITE_LINHAS, LIMITE_PADRAO_DA_GRADE } from "./limites";
import type { OperadorDeFiltro, PedidoDeLeitura } from "./types";

export const LIMITE_PADRAO = LIMITE_PADRAO_DA_GRADE;


export const MAX_TEXTO = 20_000;

export class LeituraInvalidaError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "LeituraInvalidaError";
  }
}

export interface SintaxeSql {

  quotar(nameLocal: string): string;

  marcador(values: unknown[], value: unknown): string;

  escaparLike(valueLocal: string): string;

  comparaTexto(columnQuoted: string, markerOfDefault: string): string;
}

export const SINTAXE_POSTGRES: SintaxeSql = {
  quotar: (nameLocal2) => `"${nameLocal2.replace(/"/g, '""')}"`,
  marcador: (values, valueLocal2) => {
    values.push(valueLocal2);
    return `$${values.length}`;
  },
  escaparLike: (valueLocal3) => valueLocal3.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_"),
  comparaTexto: (coluna, marker) =>
    `replace(lower(cast(${coluna} as text)), ' ', '') like ${marker} escape '\\'`,
};

export const SINTAXE_MYSQL: SintaxeSql = {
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
    throw new LeituraInvalidaError(`coluna_inexistente:${coluna}`);
  }
}


function filterClause(
  syntax: SintaxeSql,
  operator: OperadorDeFiltro,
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
      if (!Array.isArray(valueLocal6)) throw new LeituraInvalidaError("in_exige_array");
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
      throw new LeituraInvalidaError(`operador_desconhecido:${String(exhaustive)}`);
    }
  }
}

export interface ConsultaMontada {
  text: string;
  values: unknown[];
  limite: number;
  offset: number;
}


export function montarConsultaCom(
  syntaxLocal: SintaxeSql,
  request: PedidoDeLeitura,
  allowedLocal: ReadonlySet<string>,
  options: { limiteMax?: number } = {},
): ConsultaMontada {
  if (!request.schema || !request.tabela) {
    throw new LeituraInvalidaError("tabela_obrigatoria");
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



  const capFromConnection = Math.floor(options.limiteMax ?? LIMITE_LINHAS.maximo);
  const cap = Math.min(
    LIMITE_LINHAS.maximo,
    Number.isFinite(capFromConnection) && capFromConnection > 0 ? capFromConnection : LIMITE_LINHAS.maximo,
  );
  const limit = Math.min(cap, Math.max(1, Math.floor(request.limite) || LIMITE_PADRAO));
  const offset = Math.max(0, Math.floor(request.offset) || 0);
  const projection = columns.length > 0 ? columns.map((c) => syntaxLocal.quotar(c)).join(", ") : "*";
  const onde = clauses.length > 0 ? ` where ${clauses.join(" and ")}` : "";

  const text =
    `select ${projection} from ${syntaxLocal.quotar(request.schema)}.${syntaxLocal.quotar(request.tabela)}` +
    `${onde}${order} limit ${limit} offset ${offset}`;

  return { text, values, limite: limit, offset };
}


export function serializarValor(v: unknown, binaryPrefix: string): unknown {
  if (v === null || v === undefined) return null;
  if (typeof v === "bigint") return v.toString();
  if (v instanceof Date) return v.toISOString();
  if (Buffer.isBuffer(v) || v instanceof Uint8Array) return `${binaryPrefix}${Buffer.from(v).toString("hex")}`;
  if (typeof v === "string" && v.length > MAX_TEXTO) {
    return `${v.slice(0, MAX_TEXTO)}…(truncado, ${v.length} chars)`;
  }
  return v;
}

export function serializarLinha(row: Record<string, unknown>, binaryPrefixLocal: string): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) output[k] = serializarValor(v, binaryPrefixLocal);
  return output;
}
