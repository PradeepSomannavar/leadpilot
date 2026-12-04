
import { z } from "zod";

import { LIMITE_FILTROS, LIMITE_LINHAS, LIMITE_PADRAO_DA_GRADE, LIMITE_RESPOSTA_BYTES } from "./limites";
import { fontesSchema, MODOS_DE_FONTES } from "./fontes";

/** Espelha o CHECK de `external_db_connections.ssl_mode` e `ModoTls`. */
export const MODOS_TLS = ["disable", "prefer", "require", "verify-ca", "verify-full"] as const;

const modeTls = z.enum(MODOS_TLS);


export const TIPOS_DE_IDENTIFICADOR = ["phone", "email"] as const;
export type TipoDeIdentificador = (typeof TIPOS_DE_IDENTIFICADOR)[number];

/** Espelha o CHECK de `external_db_connections.db_type` e `TipoBanco`. */
export const TIPOS_DE_BANCO = ["postgres", "mysql"] as const;

export const TIPOS_DE_BANCO_ACEITOS = ["postgres", "mysql"] as const;


export function portaPadraoDoMotor(type: (typeof TIPOS_DE_BANCO)[number]): number {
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

  max_rows: z.number().int().min(LIMITE_LINHAS.minimo).max(LIMITE_LINHAS.maximo),
  max_filters: z.number().int().min(LIMITE_FILTROS.minimo).max(LIMITE_FILTROS.maximo),
  max_response_bytes: z
    .number()
    .int()
    .min(LIMITE_RESPOSTA_BYTES.minimo)
    .max(LIMITE_RESPOSTA_BYTES.maximo),

  customer_key_column: z.string().trim().min(1).max(128).nullable(),
  customer_key_kind: z.enum(TIPOS_DE_IDENTIFICADOR).nullable(),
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


export const criarConexaoSchema = z
  .object({
    label: fieldsOfConnection.label,
    host: fieldsOfConnection.host,
    port: fieldsOfConnection.port.optional(),
    db_type: z.enum(TIPOS_DE_BANCO_ACEITOS).default("postgres"),
    database_name: fieldsOfConnection.database_name,
    username: fieldsOfConnection.username,
    password: fieldsOfConnection.password,
    ssl_mode: fieldsOfConnection.ssl_mode.default("require"),
    enabled: fieldsOfConnection.enabled.default(true),
    max_rows: fieldsOfConnection.max_rows.default(LIMITE_LINHAS.padrao),
    max_filters: fieldsOfConnection.max_filters.default(LIMITE_FILTROS.padrao),
    max_response_bytes: fieldsOfConnection.max_response_bytes.default(LIMITE_RESPOSTA_BYTES.padrao),
    customer_key_column: fieldsOfConnection.customer_key_column.default(null),
    customer_key_kind: fieldsOfConnection.customer_key_kind.default(null),
  })
  .strict()
  .refine(keyOfCustomerComplete, KEY_INCOMPLETE)
  .transform((v) => ({ ...v, port: v.port ?? portaPadraoDoMotor(v.db_type) }));

/**
 * Atualização parcial. `password` é opcional: ausente = não mexer na senha
 * guardada; presente = recifrar. Nunca aceitamos as colunas cifradas cruas.
 */
export const atualizarConexaoSchema = z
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

    limit: z.coerce.number().int().min(1).max(LIMITE_LINHAS.maximo).default(LIMITE_PADRAO_DA_GRADE),
    offset: z.coerce.number().int().min(0).default(0),
    order_by: z.string().trim().min(1).max(128).optional(),
    order_desc: z.enum(["true", "false", "1", "0"]).optional(),

    colunas: z.string().max(4000).optional(),
  })
  .strict();


export const atualizarFontesSchema = z
  .object({
    source_mode: z.enum(MODOS_DE_FONTES),
    sources: fontesSchema,
  })
  .strict();
