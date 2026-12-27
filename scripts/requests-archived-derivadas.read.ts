



import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";


export const CATEGORIES = ["derivada_limpa", "ambigua", "legitima"] as const;

export type Category = (typeof CATEGORIES)[number];





export const REQUIRED_COLUMNS = [
  "categoria",
  "motivo",
  "organization_id",
  "demanda_id",
  "aberta_em",
  "conversas",
  "canais",
  "no_card",
  "mensagens",
  "checkpoints",
  "tarefas",
] as const;


export interface ClassifiedRow {
  readonly categoria: Category;
  readonly motivo: string;
  readonly organization_id: string;
  readonly demanda_id: string;

  readonly aberta_em: Date | null;
  readonly conversas: number;
  readonly canais: number;
  readonly no_card: boolean;
  readonly mensagens: number;
  readonly checkpoints: number;
  readonly tarefas: number;
}


export interface CountByOrganization {
  readonly organization_id: string;
  readonly demandas: number;
  readonly porCategoria: Readonly<Record<Category, number>>;
}

export interface Summary {
  readonly total: number;
  readonly porCategoria: Readonly<Record<Category, number>>;
  readonly porOrganizacao: readonly CountByOrganization[];

  readonly mais_antiga: Date | null;
  readonly mais_recente: Date | null;
}


export interface Query {
  readonly sql: string;
  readonly sha256: string;
}





function withoutComments(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\n]*/g, " ")
    .toLowerCase();
}





const VERBS_OF_WRITE =
  /\b(insert|update|delete|truncate|alter|drop|create|grant|revoke|copy|merge|call|do|vacuum|analyze|refresh|reindex|cluster|comment\s+on)\b/;

export function writeVerb(sql: string): string | null {
  const found = VERBS_OF_WRITE.exec(withoutComments(sql));
  return found === null ? null : found[0];
}





export function checkReadOnly(sql: string): void {
  const verb = writeVerb(sql);
  if (verb !== null) {
    throw new Error(
      `a consulta de diagnóstico contém '${verb}' fora de comentário — ` +
        "este artefato é SOMENTE-LEITURA (#2992: preservar as linhas, sem encerrar nem apagar)",
    );
  }
}


export function readQueryFromFile(path: string): Query {
  const sql = readFileSync(path, "utf8");
  if (sql.trim() === "") {
    throw new Error(`consulta vazia em ${path} — arquivo truncado não mede nada`);
  }
  return { sql, sha256: createHash("sha256").update(sql).digest("hex") };
}





export function checkColumns(names: readonly string[]): void {
  const present = new Set(names);
  const missing = REQUIRED_COLUMNS.filter((column) => !present.has(column));
  if (missing.length > 0) {
    throw new Error(
      `o resultado não tem as colunas ${missing.join(", ")} — ` +
        "a contagem sairia de um conjunto que não foi o diagnóstico",
    );
  }
}

function readNumber(value: unknown, field: string, demanda: string): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) {
    throw new Error(`coluna ${field} não numérica (${String(value)}) na demanda ${demanda}`);
  }
  return n;
}

function readData(valueLocal: unknown): Date | null {
  if (valueLocal === null || valueLocal === undefined) return null;
  if (valueLocal instanceof Date) return Number.isNaN(valueLocal.getTime()) ? null : valueLocal;
  const data = new Date(String(valueLocal));
  return Number.isNaN(data.getTime()) ? null : data;
}

function readBoolean(valueLocal2: unknown): boolean {
  return valueLocal2 === true || valueLocal2 === "t" || valueLocal2 === "true";
}


export function readRows(raw: readonly Readonly<Record<string, unknown>>[]): ClassifiedRow[] {
  return raw.map((rawLocal) => {
    const categoria = String(rawLocal.categoria);
    if (!(CATEGORIES as readonly string[]).includes(categoria)) {
      throw new Error(
        `categoria desconhecida '${categoria}' — o diagnóstico só conhece ${CATEGORIES.join(", ")}`,
      );
    }
    const demanda_id = rawLocal.demanda_id === null || rawLocal.demanda_id === undefined ? "" : String(rawLocal.demanda_id);
    const organization_id =
      rawLocal.organization_id === null || rawLocal.organization_id === undefined ? "" : String(rawLocal.organization_id);
    if (demanda_id === "" || organization_id === "") {
      throw new Error("linha sem demanda_id ou sem organization_id — contagem por instalação ficaria cega");
    }
    return {
      categoria: categoria as Category,
      motivo: String(rawLocal.motivo ?? "sem_motivo"),
      organization_id,
      demanda_id,
      aberta_em: readData(rawLocal.aberta_em),
      conversas: readNumber(rawLocal.conversas, "conversas", demanda_id),
      canais: readNumber(rawLocal.canais, "canais", demanda_id),
      no_card: readBoolean(rawLocal.no_card),
      mensagens: readNumber(rawLocal.mensagens, "mensagens", demanda_id),
      checkpoints: readNumber(rawLocal.checkpoints, "checkpoints", demanda_id),
      tarefas: readNumber(rawLocal.tarefas, "tarefas", demanda_id),
    };
  });
}

function zeroByCategory(): Record<Category, number> {
  return { derivada_limpa: 0, ambigua: 0, legitima: 0 };
}





export function summarize(rows: readonly ClassifiedRow[]): Summary {
  const byCategory = zeroByCategory();
  const byOrganization = new Map<string, { demandas: number; porCategoria: Record<Category, number> }>();
  let moreOldest: Date | null = null;
  let moreRecent: Date | null = null;

  for (const row of rows) {
    byCategory[row.categoria] += 1;

    const current = byOrganization.get(row.organization_id) ?? {
      demandas: 0,
      porCategoria: zeroByCategory(),
    };
    current.demandas += 1;
    current.porCategoria[row.categoria] += 1;
    byOrganization.set(row.organization_id, current);

    if (row.aberta_em !== null) {
      if (moreOldest === null || row.aberta_em < moreOldest) moreOldest = row.aberta_em;
      if (moreRecent === null || row.aberta_em > moreRecent) moreRecent = row.aberta_em;
    }
  }

  return {
    total: rows.length,
    porCategoria: byCategory,
    porOrganizacao: [...byOrganization.entries()]
      .map(([organization_id, valueLocal3]) => ({
        organization_id,
        demandas: valueLocal3.demandas,
        porCategoria: valueLocal3.porCategoria,
      }))
      .sort((a, b) => b.demandas - a.demandas || a.organization_id.localeCompare(b.organization_id)),
    mais_antiga: moreOldest,
    mais_recente: moreRecent,
  };
}





export function formatTsv(summary: Summary): string {
  const rowsLocal = ["categoria\torganizacao\tdemandas"];
  for (const organization of summary.porOrganizacao) {
    for (const categoria of CATEGORIES) {
      const quantity = organization.porCategoria[categoria];
      if (quantity > 0) {
        rowsLocal.push(`${categoria}\t${organization.organization_id}\t${quantity}`);
      }
    }
  }
  for (const categoria of CATEGORIES) {
    rowsLocal.push(`${categoria}\tTOTAL\t${summary.porCategoria[categoria]}`);
  }
  rowsLocal.push(`total\tTOTAL\t${summary.total}`);
  return rowsLocal.join("\n");
}

const LABEL: Readonly<Record<Category, string>> = {
  derivada_limpa: "derivada limpa (resíduo do backfill)",
  ambigua: "ambígua (precisa de decisão)",
  legitima: "legítima (não é resíduo)",
};

function dataShort(data: Date | null): string {
  return data === null ? "—" : data.toISOString().slice(0, 10);
}





export function formatReport(summaryLocal: Summary, query: Query): string {
  const rowsLocal2: string[] = [];
  rowsLocal2.push("Diagnóstico #2992 — demandas abertas derivadas de conversa arquivada");
  rowsLocal2.push(`consulta sha256 ${query.sha256.slice(0, 16)}… · somente-leitura (transação read only)`);
  rowsLocal2.push("");
  rowsLocal2.push(`candidatas: ${summaryLocal.total} · organizações: ${summaryLocal.porOrganizacao.length}`);
  if (summaryLocal.total > 0) {
    rowsLocal2.push(`abertas entre ${dataShort(summaryLocal.mais_antiga)} e ${dataShort(summaryLocal.mais_recente)}`);
  }
  rowsLocal2.push("");
  for (const categoria of CATEGORIES) {
    rowsLocal2.push(`  ${String(summaryLocal.porCategoria[categoria]).padStart(6)}  ${LABEL[categoria]}`);
  }
  if (summaryLocal.porOrganizacao.length > 0) {
    rowsLocal2.push("");
    rowsLocal2.push("por organização:");
    for (const organizationLocal of summaryLocal.porOrganizacao) {
      const parts = CATEGORIES.filter((categoria) => organizationLocal.porCategoria[categoria] > 0).map(
        (categoria) => `${categoria}=${organizationLocal.porCategoria[categoria]}`,
      );
      rowsLocal2.push(`  ${organizationLocal.organization_id}  ${parts.join(" ")}`);
    }
  }
  rowsLocal2.push("");
  rowsLocal2.push("Nada foi escrito: o diagnóstico é read-only e este script não encerra, não apaga");
  rowsLocal2.push("e não inventa desfecho. O destino das linhas é decisão de produto (#2992).");
  return rowsLocal2.join("\n");
}
