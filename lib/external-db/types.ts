
import type { IdentifierType } from "./schemas";

/** Modos de TLS aceitos, alinhados ao CHECK de `external_db_connections.ssl_mode`. */
export type ModoTls = "disable" | "prefer" | "require" | "verify-ca" | "verify-full";


export type SourceMode = "all" | "list";


export type DatabaseType = "postgres" | "mysql";


export interface ExternalConnection {
  id: string;
  organizationId: string;

  dbType: DatabaseType;
  label: string;
  host: string;
  port: number;
  database: string;
  username: string;
  password: string;
  sslMode: ModoTls;

  maxRows: number;

  maxFilters: number;

  maxResponseBytes: number;

  chaveDoCliente: CustomerKey | null;

  sourceMode: SourceMode;

  fontes: Array<{ schema: string; tabela: string; colunas: string[] | null; descricao: string }>;
  versao: string;
}

export interface CustomerKey {
  coluna: string;
  tipo: IdentifierType;
}


export interface ExternalColumn {
  nome: string;
  tipo: string;
  nulavel: boolean;
  posicao: number;
}


export interface ExternalTable {
  schema: string;
  nome: string;
  tipo: "tabela" | "view" | "outro";
  colunas: ExternalColumn[];

  chavePrimaria: string[];

  estimativaLinhas: number;

  descricao?: string;
}


export type FilterOperator =
  | "eq"
  | "ne"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "contem"
  | "comeca_com"
  | "in"
  | "nulo"
  | "nao_nulo";

export interface ReadFilter {
  coluna: string;
  operador: FilterOperator;
  valor?: unknown;
}

export interface ReadRequest {
  schema: string;
  tabela: string;

  colunas: string[];
  filtros: ReadFilter[];
  ordem?: { coluna: string; desc?: boolean };
  limite: number;
  offset: number;
}
