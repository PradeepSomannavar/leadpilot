import type pg from "pg";

import { getRequestPool } from "@/lib/agent-engine/db/request-pool";

export type Parametros = readonly unknown[];

export interface Db {
  query<T>(sql: string, parameters?: Parametros): Promise<T[]>;
  queryOne<T>(sql: string, parametersLocal?: Parametros): Promise<T | null>;
}

class EntryOfPool implements Db {
  constructor(private readonly pool: () => pg.Pool) {}

  async query<T>(sql: string, parametersLocal2: Parametros = []): Promise<T[]> {
    const result = await this.pool().query(sql, parametersLocal2 as unknown[]);
    return result.rows as T[];
  }

  async queryOne<T>(sql: string, parametersLocal3: Parametros = []): Promise<T | null> {
    const rowsLocal = await this.query<T>(sql, parametersLocal3);
    if (rowsLocal.length > 1) {
      throw new Error(`queryOne devolveu ${rowsLocal.length} linhas — o SQL precisa de limit 1`);
    }
    return rowsLocal[0] ?? null;
  }
}

export function criarPorta(pool: pg.Pool): Db {
  return new EntryOfPool(() => pool);
}

const entryOfProcess: Db = new EntryOfPool(() => getRequestPool());

export function portaDaAplicacao(): Db {
  return entryOfProcess;
}

export function query<T>(sql: string, parametersLocal4?: Parametros): Promise<T[]> {
  return portaDaAplicacao().query<T>(sql, parametersLocal4);
}

export function queryOne<T>(sql: string, parametersLocal5?: Parametros): Promise<T | null> {
  return portaDaAplicacao().queryOne<T>(sql, parametersLocal5);
}

