
import type { TipoDeIdentificador } from "./schemas";

/** Modos de TLS aceitos, alinhados ao CHECK de `external_db_connections.ssl_mode`. */
export type ModoTls = "disable" | "prefer" | "require" | "verify-ca" | "verify-full";


export type ModoDeFontes = "all" | "list";


export type TipoBanco = "postgres" | "mysql";


export interface ConexaoExterna {
  id: string;
  organizationId: string;

  dbType: TipoBanco;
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

  chaveDoCliente: ChaveDoCliente | null;

  sourceMode: ModoDeFontes;

  fontes: Array<{ schema: string; tabela: string; colunas: string[] | null; descricao: string }>;
  versao: string;
}

export interface ChaveDoCliente {
  coluna: string;
  tipo: TipoDeIdentificador;
}


export interface ColunaExterna {
  nome: string;
  tipo: string;
  nulavel: boolean;
  posicao: number;
}


export interface TabelaExterna {
  schema: string;
  nome: string;
  tipo: "tabela" | "view" | "outro";
  colunas: ColunaExterna[];

  chavePrimaria: string[];

  estimativaLinhas: number;

  descricao?: string;
}


export type OperadorDeFiltro =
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

export interface FiltroDeLeitura {
  coluna: string;
  operador: OperadorDeFiltro;
  valor?: unknown;
}

export interface PedidoDeLeitura {
  schema: string;
  tabela: string;

  colunas: string[];
  filtros: FiltroDeLeitura[];
  ordem?: { coluna: string; desc?: boolean };
  limite: number;
  offset: number;
}
