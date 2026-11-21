/** Tipos compartilhados do conector de PostgreSQL externo. */
import type { TipoDeIdentificador } from "./schemas";

/** Modos de TLS aceitos, alinhados ao CHECK de `external_db_connections.ssl_mode`. */
export type ModoTls = "disable" | "prefer" | "require" | "verify-ca" | "verify-full";

/** Modos das fontes liberadas, alinhados ao CHECK de `external_db_connections.source_mode`. */
export type ModoDeFontes = "all" | "list";

/** Motores aceitos, alinhados ao CHECK de `external_db_connections.db_type`. Mais motores que a API aceita hoje: ver `TIPOS_DE_BANCO_ACEITOS` em `schemas.ts`. */
export type TipoBanco = "postgres" | "mysql";

/** Conexão já decifrada, pronta para abrir o pool. */
export interface ConexaoExterna {
  id: string;
  organizationId: string;
  /** Qual motor fala com este banco. Até a Fatia 4a (coluna `db_type`), todo cadastro é PostgreSQL. */
  dbType: TipoBanco;
  label: string;
  host: string;
  port: number;
  database: string;
  username: string;
  password: string;
  sslMode: ModoTls;
  /** Teto de linhas por consulta escolhido pela organização (`max_rows`). */
  maxRows: number;
  /** Teto de filtros por consulta (`max_filters`). */
  maxFilters: number;
  /** Teto de bytes da resposta devolvida ao modelo (`max_response_bytes`). */
  maxResponseBytes: number;
  /** Qual coluna das tabelas externas guarda o telefone ou o e-mail do cliente. */
  chaveDoCliente: ChaveDoCliente | null;
  /** `all` = vê tudo que o usuário do banco vê; `list` = só `fontes`. */
  sourceMode: ModoDeFontes;
  /** Fontes liberadas (só valem com `sourceMode = "list"`; em `all` vem vazio). */
  fontes: Array<{ schema: string; tabela: string; colunas: string[] | null; descricao: string }>;
  versao: string;
}

export interface ChaveDoCliente {
  coluna: string;
  tipo: TipoDeIdentificador;
}

/** Uma coluna do catálogo externo, na ordem em que aparece na tabela. */
export interface ColunaExterna {
  nome: string;
  tipo: string;
  nulavel: boolean;
  posicao: number;
}

/** Uma tabela ou view do banco externo, com as colunas do momento da leitura. */
export interface TabelaExterna {
  schema: string;
  nome: string;
  tipo: "tabela" | "view" | "outro";
  colunas: ColunaExterna[];
  /** Colunas da chave primária, na ordem do índice. Vazio em view/sem PK. */
  chavePrimaria: string[];
  /** Estimativa do planner (`pg_class.reltuples`), não uma contagem exata. */
  estimativaLinhas: number;
  /** Descrição escrita pelo administrador da conexão (só em modo `list`). */
  descricao?: string;
}

/** Operadores aceitos no filtro da consulta — vocabulário FECHADO, de propósito. */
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
  /** Vazio = todas as colunas (`*`). */
  colunas: string[];
  filtros: FiltroDeLeitura[];
  ordem?: { coluna: string; desc?: boolean };
  limite: number;
  offset: number;
}
