
import { closePool as fecharPoolPostgres, closeAllPools as fecharTodosPostgres, getPool, testConnection as testarPostgres } from "./connection";
import type { TestResult } from "./connection";
import { createPostgresDialect, type Dialect } from "./dialect";
import { createMysqlDialect } from "./dialects/mysql/dialect";
import { closeMysqlPool, closeAllMysqlPools, testMysqlConnection } from "./dialects/mysql/connection";
import type { ExternalConnection, DatabaseType } from "./types";

export type { TestResult };

export interface DatabaseDriver {

  abrirDialeto(connection: ExternalConnection): Dialect;

  testar(connectionLocal: ExternalConnection): Promise<TestResult>;
  /** Derruba o pool da conexão, se houver (editar credencial, desativar, apagar). */
  fecharPool(connectionId: string): Promise<void>;

  fecharTodosOsPools(): Promise<void>;
}

export class DriverIndisponivelError extends Error {
  constructor(type: DatabaseType) {
    super(`engine driver "${type}" isn't installed`);
    this.name = "DriverIndisponivelError";
  }
}

const postgres: DatabaseDriver = {
  abrirDialeto: (connectionLocal2) =>
    createPostgresDialect(getPool(connectionLocal2), { modo: connectionLocal2.sourceMode, fontes: connectionLocal2.fontes }),
  testar: (connectionLocal3) => testarPostgres(connectionLocal3),
  fecharPool: (connectionId) => fecharPoolPostgres(connectionId),
  fecharTodosOsPools: () => fecharTodosPostgres(),
};

const mysql: DatabaseDriver = {
  abrirDialeto: (connectionLocal4) => createMysqlDialect(connectionLocal4, { modo: connectionLocal4.sourceMode, fontes: connectionLocal4.fontes }),
  testar: (connectionLocal5) => testMysqlConnection(connectionLocal5),
  fecharPool: (connectionId) => closeMysqlPool(connectionId),
  fecharTodosOsPools: () => closeAllMysqlPools(),
};

/** Os drivers instalados. */
const DRIVERS: Partial<Record<DatabaseType, DatabaseDriver>> = { postgres, mysql };

function installed(): DatabaseDriver[] {
  return Object.values(DRIVERS).filter((d): d is DatabaseDriver => d !== undefined);
}

export function driverDe(typeLocal: DatabaseType): DatabaseDriver {
  const driver = DRIVERS[typeLocal];
  if (!driver) throw new DriverIndisponivelError(typeLocal);
  return driver;
}

export function openDialect(connectionLocal6: ExternalConnection): Dialect {
  return driverDe(connectionLocal6.dbType).abrirDialeto(connectionLocal6);
}

export function testConnection(connectionLocal7: ExternalConnection): Promise<TestResult> {
  return driverDe(connectionLocal7.dbType).testar(connectionLocal7);
}


export async function closePool(connectionId: string): Promise<void> {
  await Promise.all(installed().map((d) => d.fecharPool(connectionId)));
}

export async function closeAllPools(): Promise<void> {
  await Promise.all(installed().map((d) => d.fecharTodosOsPools()));
}
