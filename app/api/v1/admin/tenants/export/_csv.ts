/** The tenant CSV file — columns, escaping, and redaction (issue #2777). */
import type { AdminTenantRow } from "@/hooks/useAdminTenants";
import { neutralizeFormula } from "@/lib/csv/neutralizar-formula";
import { REDACTED_NOTE, alreadyRedacted } from "@/lib/lgpd/cascata";

/**
 * The 11 `AdminTenantRow` columns (`hooks/useAdminTenants.ts`), in the SAME
 * ORDER returned by the read route. No invented fields:
 */
export const COLUNAS_DO_CSV = [
  "id",
  "slug",
  "display_name",
  "legal_name",
  "cnpj",
  "status",
  "onboarded_at",
  "suspended_at",
  "created_at",
  "user_count",
  "conversations_count",
] as const;

/** RFC 4180, plus neutralization of cells beginning with a formula character. */
function csvEscape(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = typeof value === "string" ? neutralizeFormula(value) : String(value);
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

/** The count is emitted as a PLAIN NUMBER. */
function rowCount(value: unknown): string | number {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return (value[0] as { count?: number } | undefined)?.count ?? 0;
  if (typeof value === "object") {
    const count = (value as { count?: unknown }).count;
    return typeof count === "number" ? count : "";
  }
  return value as string | number;
}

/** The identity text of a `redacted` tenant, based on the cascade marker. */
function redactedText(value: string | null): string | null {
  if (value === null) return null;
  // Already redacted by anonymization: this EXACT value goes into the file.
  // Rewriting it would remove the marker that makes the row understandable.
  if (value === REDACTED_NOTE || alreadyRedacted(value)) {
    return value;
  }
  return REDACTED_NOTE;
}

/** One data row, in the exact order of `COLUNAS_DO_CSV`. */
export function linhaDoCsv(row: AdminTenantRow): string {
  const redacted = row.status === "redacted";
  return [
    row.id,
    row.slug,
    redacted ? redactedText(row.display_name) : row.display_name,
    redacted ? redactedText(row.legal_name) : row.legal_name,
    redacted ? null : row.cnpj,
    row.status,
    row.onboarded_at,
    row.suspended_at,
    row.created_at,
    rowCount(row.user_count),
    rowCount(row.conversations_count),
  ]
    .map(csvEscape)
    .join(",");
}

/** BOM + header + rows. */
export function csvDosTenants(rows: readonly AdminTenantRow[]): string {
  const fileRows = [COLUNAS_DO_CSV.join(","), ...rows.map(linhaDoCsv)];
  return `\uFEFF${fileRows.join("\n")}\n`;
}

/**
 * `tenants-YYYY-MM-DD.csv` — the SAME format as the audit export
 * (`audit-YYYY-MM-DD.csv`), with only the prefix changed:
 */
export function nomeDoArquivo(today: Date = new Date()): string {
  return `tenants-${today.toISOString().slice(0, 10)}.csv`;
}
