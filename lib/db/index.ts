/** A PORTA ÚNICA DO POSTGRES (#3715, fase F0/F1). */
import type pg from "pg";

import { getRequestPool } from "@/lib/agent-engine/db/request-pool";

/** Parâmetros vinculados na ordem dos `$1`, `$2`… do SQL. */
export type Parametros = readonly unknown[];

/** O que um domínio precisa do banco. Dois métodos, de propósito: */
export interface Db {
  /** Todas as linhas. Sem `limit` no SQL, o banco devolve o que houver. */
  query<T>(sql: string, parametros?: Parametros): Promise<T[]>;
  /** Zero ou uma linha — o `.maybeSingle()` do PostgREST. */
  queryOne<T>(sql: string, parametros?: Parametros): Promise<T | null>;
}

class PortaDoPool implements Db {
  /** O pool é resolvido na CONSULTA, não ao montar a porta: montá-la não abre nada. */
  constructor(private readonly pool: () => pg.Pool) {}

  async query<T>(sql: string, parametros: Parametros = []): Promise<T[]> {
    const resultado = await this.pool().query(sql, parametros as unknown[]);
    return resultado.rows as T[];
  }

  async queryOne<T>(sql: string, parametros: Parametros = []): Promise<T | null> {
    const linhas = await this.query<T>(sql, parametros);
    if (linhas.length > 1) {
      throw new Error(`queryOne devolveu ${linhas.length} linhas — o SQL precisa de limit 1`);
    }
    return linhas[0] ?? null;
  }
}

/** Liga a porta a um pool já existente — a forma que os testes usam. */
export function criarPorta(pool: pg.Pool): Db {
  return new PortaDoPool(() => pool);
}

const portaDoProcesso: Db = new PortaDoPool(() => getRequestPool());

/** A porta do processo, sobre o pool que já é dele (criado na primeira consulta, nunca no import). */
export function portaDaAplicacao(): Db {
  return portaDoProcesso;
}

export function query<T>(sql: string, parametros?: Parametros): Promise<T[]> {
  return portaDaAplicacao().query<T>(sql, parametros);
}

export function queryOne<T>(sql: string, parametros?: Parametros): Promise<T | null> {
  return portaDaAplicacao().queryOne<T>(sql, parametros);
}

