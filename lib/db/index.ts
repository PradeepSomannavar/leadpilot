import type pg from "pg";

import { getRequestPool } from "@/lib/agent-engine/db/request-pool";

export type Parameters = readonly unknown[];

export interface Db {
  query<T>(sql: string, parameters?: Parameters): Promise<T[]>;
  queryOne<T>(sql: string, parametersLocal?: Parameters): Promise<T | null>;
}

class EntryOfPool implements Db {
  constructor(private readonly pool: () => pg.Pool) {}

  async query<T>(sql: string, parametersLocal2: Parameters = []): Promise<T[]> {
    const result = await this.pool().query(sql, parametersLocal2 as unknown[]);
    return result.rows as T[];
  }

  async queryOne<T>(sql: string, parametersLocal3: Parameters = []): Promise<T | null> {
    const rowsLocal = await this.query<T>(sql, parametersLocal3);
    if (rowsLocal.length > 1) {
      throw new Error(`queryOne devolveu ${rowsLocal.length} linhas — o SQL precisa de limit 1`);
    }
    return rowsLocal[0] ?? null;
  }
}

export function createPort(pool: pg.Pool): Db {
  return new EntryOfPool(() => pool);
}

const entryOfProcess: Db = new EntryOfPool(() => getRequestPool());

export function applicationPort(): Db {
  return entryOfProcess;
}

export function query<T>(sql: string, parametersLocal4?: Parameters): Promise<T[]> {
  return applicationPort().query<T>(sql, parametersLocal4);
}

export function queryOne<T>(sql: string, parametersLocal5?: Parameters): Promise<T | null> {
  return applicationPort().queryOne<T>(sql, parametersLocal5);
}

