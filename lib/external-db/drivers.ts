
import { fecharPool as fecharPoolPostgres, fecharTodosOsPools as fecharTodosPostgres, obterPool, testarConexao as testarPostgres } from "./conexao";
import type { ResultadoDeTeste } from "./conexao";
import { criarDialetoPostgres, type Dialeto } from "./dialeto";
import { criarDialetoMysql } from "./dialetos/mysql/dialeto";
import { fecharPoolMysql, fecharTodosOsPoolsMysql, testarConexaoMysql } from "./dialetos/mysql/conexao";
import type { ConexaoExterna, TipoBanco } from "./types";

export type { ResultadoDeTeste };

export interface DriverDeBanco {

  abrirDialeto(connection: ConexaoExterna): Dialeto;

  testar(connectionLocal: ConexaoExterna): Promise<ResultadoDeTeste>;
  /** Derruba o pool da conexão, se houver (editar credencial, desativar, apagar). */
  fecharPool(connectionId: string): Promise<void>;

  fecharTodosOsPools(): Promise<void>;
}

export class DriverIndisponivelError extends Error {
  constructor(type: TipoBanco) {
    super(`engine driver "${type}" isn't installed`);
    this.name = "DriverIndisponivelError";
  }
}

const postgres: DriverDeBanco = {
  abrirDialeto: (connectionLocal2) =>
    criarDialetoPostgres(obterPool(connectionLocal2), { modo: connectionLocal2.sourceMode, fontes: connectionLocal2.fontes }),
  testar: (connectionLocal3) => testarPostgres(connectionLocal3),
  fecharPool: (connectionId) => fecharPoolPostgres(connectionId),
  fecharTodosOsPools: () => fecharTodosPostgres(),
};

const mysql: DriverDeBanco = {
  abrirDialeto: (connectionLocal4) => criarDialetoMysql(connectionLocal4, { modo: connectionLocal4.sourceMode, fontes: connectionLocal4.fontes }),
  testar: (connectionLocal5) => testarConexaoMysql(connectionLocal5),
  fecharPool: (connectionId) => fecharPoolMysql(connectionId),
  fecharTodosOsPools: () => fecharTodosOsPoolsMysql(),
};

/** Os drivers instalados. */
const DRIVERS: Partial<Record<TipoBanco, DriverDeBanco>> = { postgres, mysql };

function installed(): DriverDeBanco[] {
  return Object.values(DRIVERS).filter((d): d is DriverDeBanco => d !== undefined);
}

export function driverDe(typeLocal: TipoBanco): DriverDeBanco {
  const driver = DRIVERS[typeLocal];
  if (!driver) throw new DriverIndisponivelError(typeLocal);
  return driver;
}

export function abrirDialeto(connectionLocal6: ConexaoExterna): Dialeto {
  return driverDe(connectionLocal6.dbType).abrirDialeto(connectionLocal6);
}

export function testarConexao(connectionLocal7: ConexaoExterna): Promise<ResultadoDeTeste> {
  return driverDe(connectionLocal7.dbType).testar(connectionLocal7);
}


export async function fecharPool(connectionId: string): Promise<void> {
  await Promise.all(installed().map((d) => d.fecharPool(connectionId)));
}

export async function fecharTodosOsPools(): Promise<void> {
  await Promise.all(installed().map((d) => d.fecharTodosOsPools()));
}
