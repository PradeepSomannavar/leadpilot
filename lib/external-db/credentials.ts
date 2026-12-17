
import type { SupabaseClient } from "@supabase/supabase-js";

import { bufToBytea, byteaToBuffer, decryptKey, encryptKey } from "@/lib/crypto/aes_gcm";
import { logger } from "@/lib/logger";

import { FILTER_LIMIT, ROW_LIMIT, RESPONSE_BYTE_LIMIT } from "./limits";
import { readSourcesFromDatabase, type Source } from "./sources";
import type { IdentifierType } from "./schemas";
import type { ExternalConnection, SourceMode, ModoTls, DatabaseType } from "./types";


function limitOrDefault(value: number | null, defaultValue: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : defaultValue;
}

/**
 * Cifra a senha para gravação. As três colunas seguem `ai_provider_credentials`
 * (AES-256-GCM).
 */
export function encryptPassword(senha: string): {
  password_encrypted: string;
  password_iv: string;
  password_tag: string;
} {
  const e = encryptKey(senha);
  return {
    password_encrypted: bufToBytea(e.ciphertext),
    password_iv: bufToBytea(e.iv),
    password_tag: bufToBytea(e.tag),
  };
}

export type NoConnectionReason =
  | "nao_encontrada"
  | "desativada"
  | "cifra_indisponivel"
  | "banco";

export type ConnectionRead =
  | { ok: true; conexao: ExternalConnection }
  | { ok: false; motivo: NoConnectionReason };

interface ConnectionRow {
  id: string;
  organization_id: string;
  db_type: DatabaseType;
  label: string;
  host: string;
  port: number;
  database_name: string;
  username: string;
  password_encrypted: unknown;
  password_iv: unknown;
  password_tag: unknown;
  ssl_mode: ModoTls;
  enabled: boolean;
  max_rows: number | null;
  max_filters: number | null;
  max_response_bytes: number | null;
  customer_key_column: string | null;
  customer_key_kind: IdentifierType | null;
  source_mode: string;
  sources: unknown;
  updated_at: string;
}


function ruleOfSourcesFromRow(row: ConnectionRow): { sourceMode: SourceMode; fontes: Source[] } {
  if (row.source_mode === "all") return { sourceMode: "all", fontes: [] };

  const read = readSourcesFromDatabase(row.sources);
  if (!read.ok) {
    logger.warn("[external-db.fontes] lista de fontes inválida no banco — tratando como vazia", {
      organizationId: row.organization_id,
      connectionId: row.id,
    });
    return { sourceMode: "list", fontes: [] };
  }
  return { sourceMode: "list", fontes: read.fontes };
}

export async function loadConnection(
  admin: SupabaseClient,
  organizationId: string,
  connectionId: string,
): Promise<ConnectionRead> {
  const { data, error } = await admin
    .from("external_db_connections")
    .select(
      "id, organization_id, db_type, label, host, port, database_name, username, password_encrypted, password_iv, password_tag, ssl_mode, enabled, max_rows, max_filters, max_response_bytes, customer_key_column, customer_key_kind, source_mode, sources, updated_at",
    )
    .eq("organization_id", organizationId)
    .eq("id", connectionId)
    .maybeSingle<ConnectionRow>();

  if (error) {
    logger.error("[external-db.credencial] leitura falhou", {
      organizationId,
      connectionId,
      error: error.message,
    });
    return { ok: false, motivo: "banco" };
  }
  if (!data) return { ok: false, motivo: "nao_encontrada" };
  if (!data.enabled) return { ok: false, motivo: "desativada" };

  let password: string;
  try {
    password = decryptKey({
      ciphertext: byteaToBuffer(data.password_encrypted),
      iv: byteaToBuffer(data.password_iv),
      tag: byteaToBuffer(data.password_tag),
    });
  } catch {
    // Não loga o erro do decrypt com detalhe que possa conter material da chave.
    return { ok: false, motivo: "cifra_indisponivel" };
  }

  return {
    ok: true,
    conexao: {
      id: data.id,
      organizationId: data.organization_id,
      dbType: data.db_type,
      label: data.label,
      host: data.host,
      port: data.port,
      database: data.database_name,
      username: data.username,
      password,
      sslMode: data.ssl_mode,
      maxRows: limitOrDefault(data.max_rows, ROW_LIMIT.padrao),
      maxFilters: limitOrDefault(data.max_filters, FILTER_LIMIT.padrao),
      maxResponseBytes: limitOrDefault(data.max_response_bytes, RESPONSE_BYTE_LIMIT.padrao),
      chaveDoCliente:
        data.customer_key_column && data.customer_key_kind
          ? { coluna: data.customer_key_column, tipo: data.customer_key_kind }
          : null,
      ...ruleOfSourcesFromRow(data),
      versao: data.updated_at,
    },
  };
}
