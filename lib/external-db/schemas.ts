
import { z } from "zod";

import { FILTER_LIMIT, ROW_LIMIT, DEFAULT_GRID_LIMIT, RESPONSE_BYTE_LIMIT } from "./limits";
import { sourcesSchema, SOURCE_MODES } from "./sources";

/** Espelha o CHECK de `external_db_connections.ssl_mode` e `ModoTls`. */
export const TLS_MODES = ["disable", "prefer", "require", "verify-ca", "verify-full"] as const;

const modeTls = z.enum(TLS_MODES);


export const IDENTIFIER_TYPES = ["phone", "email"] as const;
export type IdentifierType = (typeof IDENTIFIER_TYPES)[number];

/** Espelha o CHECK de `external_db_connections.db_type` e `TipoBanco`. */
export const DATABASE_TYPES = ["postgres", "mysql"] as const;

export const SUPPORTED_DATABASE_TYPES = ["postgres", "mysql"] as const;


export function engineDefaultPort(type: (typeof DATABASE_TYPES)[number]): number {
  return type === "mysql" ? 3306 : 5432;
}

const fieldsOfConnection = {
  label: z.string().trim().min(1).max(80),
  host: z.string().trim().min(1).max(255),
  port: z.number().int().min(1).max(65535),
  database_name: z.string().trim().min(1).max(128),
  username: z.string().trim().min(1).max(128),
  password: z.string().min(1).max(2048),
  ssl_mode: modeTls,
  enabled: z.boolean(),

  max_rows: z.number().int().min(ROW_LIMIT.minimo).max(ROW_LIMIT.maximo),
  max_filters: z.number().int().min(FILTER_LIMIT.minimo).max(FILTER_LIMIT.maximo),
  max_response_bytes: z
    .number()
    .int()
    .min(RESPONSE_BYTE_LIMIT.minimo)
    .max(RESPONSE_BYTE_LIMIT.maximo),

  customer_key_column: z.string().trim().min(1).max(128).nullable(),
  customer_key_kind: z.enum(IDENTIFIER_TYPES).nullable(),
};


function keyOfCustomerComplete(v: {
  customer_key_column?: string | null;
  customer_key_kind?: string | null;
}): boolean {
  const coluna = v.customer_key_column;
  const typeLocal = v.customer_key_kind;
  return (coluna === undefined) === (typeLocal === undefined) && (coluna == null) === (typeLocal == null);
}

const KEY_INCOMPLETE = {
  path: ["customer_key_column"],
  message: "customer_key_column and customer_key_kind come together, or neither",
};


export const createConnectionSchema = z
  .object({
    label: fieldsOfConnection.label,
    host: fieldsOfConnection.host,
    port: fieldsOfConnection.port.optional(),
    db_type: z.enum(SUPPORTED_DATABASE_TYPES).default("postgres"),
    database_name: fieldsOfConnection.database_name,
    username: fieldsOfConnection.username,
    password: fieldsOfConnection.password,
    ssl_mode: fieldsOfConnection.ssl_mode.default("require"),
    enabled: fieldsOfConnection.enabled.default(true),
    max_rows: fieldsOfConnection.max_rows.default(ROW_LIMIT.padrao),
    max_filters: fieldsOfConnection.max_filters.default(FILTER_LIMIT.padrao),
    max_response_bytes: fieldsOfConnection.max_response_bytes.default(RESPONSE_BYTE_LIMIT.padrao),
    customer_key_column: fieldsOfConnection.customer_key_column.default(null),
    customer_key_kind: fieldsOfConnection.customer_key_kind.default(null),
  })
  .strict()
  .refine(keyOfCustomerComplete, KEY_INCOMPLETE)
  .transform((v) => ({ ...v, port: v.port ?? engineDefaultPort(v.db_type) }));

/**
 * Atualização parcial. `password` é opcional: ausente = não mexer na senha
 * guardada; presente = recifrar. Nunca aceitamos as colunas cifradas cruas.
 */
export const updateConnectionSchema = z
  .object({
    label: fieldsOfConnection.label.optional(),
    host: fieldsOfConnection.host.optional(),
    port: fieldsOfConnection.port.optional(),
    database_name: fieldsOfConnection.database_name.optional(),
    username: fieldsOfConnection.username.optional(),
    password: fieldsOfConnection.password.optional(),
    ssl_mode: fieldsOfConnection.ssl_mode.optional(),
    enabled: fieldsOfConnection.enabled.optional(),
    max_rows: fieldsOfConnection.max_rows.optional(),
    max_filters: fieldsOfConnection.max_filters.optional(),
    max_response_bytes: fieldsOfConnection.max_response_bytes.optional(),
    customer_key_column: fieldsOfConnection.customer_key_column.optional(),
    customer_key_kind: fieldsOfConnection.customer_key_kind.optional(),
  })
  .strict()
  .refine(keyOfCustomerComplete, KEY_INCOMPLETE);

/**
 * Leitura paginada. Sem FILTRO de propósito: filtro carrega VALOR, valor carrega
 * PII, e querystring vai para log de proxy.
 */
export const leituraQuerySchema = z
  .object({

    limit: z.coerce.number().int().min(1).max(ROW_LIMIT.maximo).default(DEFAULT_GRID_LIMIT),
    offset: z.coerce.number().int().min(0).default(0),
    order_by: z.string().trim().min(1).max(128).optional(),
    order_desc: z.enum(["true", "false", "1", "0"]).optional(),

    colunas: z.string().max(4000).optional(),
  })
  .strict();


export const updateSourcesSchema = z
  .object({
    source_mode: z.enum(SOURCE_MODES),
    sources: sourcesSchema,
  })
  .strict();
