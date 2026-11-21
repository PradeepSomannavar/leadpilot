/** O ARQUIVO CSV dos tenants — colunas, escape e o redigimento (issue #2777). */
import type { AdminTenantRow } from "@/hooks/useAdminTenants";
import { neutralizarFormula } from "@/lib/csv/neutralizar-formula";
import { NOTA_REDIGIDA, jaRedigida } from "@/lib/lgpd/cascata";

/**
 * As 11 colunas da `AdminTenantRow` (`hooks/useAdminTenants.ts`), NA ORDEM em
 * que a rota de leitura as devolve. Sem campo inventado:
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

/** RFC 4180, mais a neutralização de célula que começa com caractere de fórmula. */
function csvEscape(valor: unknown): string {
  if (valor === null || valor === undefined) return "";
  const texto = typeof valor === "string" ? neutralizarFormula(valor) : String(valor);
  if (/[",\n\r]/.test(texto)) return `"${texto.replace(/"/g, '""')}"`;
  return texto;
}

/** A contagem vira NÚMERO SIMPLES. */
function contagem(valor: unknown): string | number {
  if (valor === null || valor === undefined) return "";
  if (Array.isArray(valor)) return (valor[0] as { count?: number } | undefined)?.count ?? 0;
  if (typeof valor === "object") {
    const count = (valor as { count?: unknown }).count;
    return typeof count === "number" ? count : "";
  }
  return valor as string | number;
}

/** O texto de identidade de um tenant `redacted`, pelo marcador da cascata. */
function textoRedigido(valor: string | null): string | null {
  if (valor === null) return null;
  // Já redigido pela anonimização: é ESSE valor que vai para o arquivo, e
  // reescrevê-lo comeria a marca que torna a leitura possível.
  if (valor === NOTA_REDIGIDA || jaRedigida(valor)) {
    return valor;
  }
  return NOTA_REDIGIDA;
}

/** Uma linha de dados — na ordem exata de `COLUNAS_DO_CSV`. */
export function linhaDoCsv(linha: AdminTenantRow): string {
  const redigida = linha.status === "redacted";
  return [
    linha.id,
    linha.slug,
    redigida ? textoRedigido(linha.display_name) : linha.display_name,
    redigida ? textoRedigido(linha.legal_name) : linha.legal_name,
    redigida ? null : linha.cnpj,
    linha.status,
    linha.onboarded_at,
    linha.suspended_at,
    linha.created_at,
    contagem(linha.user_count),
    contagem(linha.conversations_count),
  ]
    .map(csvEscape)
    .join(",");
}

/** BOM + cabeçalho + linhas. */
export function csvDosTenants(linhas: readonly AdminTenantRow[]): string {
  const linhasDoArquivo = [COLUNAS_DO_CSV.join(","), ...linhas.map(linhaDoCsv)];
  return `\uFEFF${linhasDoArquivo.join("\n")}\n`;
}

/**
 * `tenants-YYYY-MM-DD.csv` — o MESMO formato do export de auditoria
 * (`audit-YYYY-MM-DD.csv`), só muda o prefixo:
 */
export function nomeDoArquivo(hoje: Date = new Date()): string {
  return `tenants-${hoje.toISOString().slice(0, 10)}.csv`;
}
