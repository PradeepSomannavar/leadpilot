import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  queryMysql,
  closeAllMysqlPools,
  getMysqlPool,
  testMysqlConnection,
} from "@/lib/external-db/dialects/mysql/conexao";
import { WRITE_NOTICE, BROAD_READ_NOTICE } from "@/lib/external-db/dialects/mysql/grants";
import { describeMysqlTable, listMysqlTables } from "@/lib/external-db/dialects/mysql/introspeccao";
import { readMysqlTable } from "@/lib/external-db/dialects/mysql/leitura";
import type { ReadRequest } from "@/lib/external-db/types";

import {
  dropDatabase,
  dropUser,
  connectAsRoot,
  connectionFor,
  createUser,
  shortError,
  createDatabase,
  record,
  type Root,
  type TestUser,
} from "./ajudante";

let root: Root;
let database: string;
const users: TestUser[] = [];

const ALLOWED_ORDERS = new Set(["id", "criado", "total", "foto", "nota"]);

function order(extra: Partial<ReadRequest> = {}): ReadRequest {
  return { schema: database, tabela: "pedidos", colunas: [], filtros: [], limite: 50, offset: 0, ...extra };
}

beforeAll(async () => {
  root = await connectAsRoot();
  database = await createDatabase(root, "dialeto");
  const q = (sql: string) => root.query(sql);
  await q(`create table \`${database}\`.clientes (id int not null, org int not null, nome varchar(80), primary key (org, id)) engine=InnoDB`);
  await q(
    `create table \`${database}\`.pedidos (id bigint not null primary key, criado datetime, total decimal(10,2), foto blob, nota varchar(100)) engine=InnoDB`,
  );
  await q(`create view \`${database}\`.v_pedidos as select id, total from \`${database}\`.pedidos`);
  await q(
    `insert into \`${database}\`.pedidos values (9007199254740993, '2026-10-08 10:00:00', 12.50, X'DEAD', 'CB 250 F Twister'), (2, '2026-10-09 11:30:00', 3.10, NULL, 'João Silva')`,
  );
});

afterAll(async () => {
  await closeAllMysqlPools();
  for (const u of users) await dropUser(root, u);
  await dropDatabase(root, database);
  await root.end().catch(() => undefined);
});

describe("introspection against real MySQL", () => {
  it("only lists the tables and views from the connection database, never the server catalog", async () => {
    const pool = getMysqlPool(connectionFor(database));
    const tables = await listMysqlTables(pool, database);
    expect(tables.map((t) => t.nome).sort()).toEqual(["clientes", "pedidos", "v_pedidos"]);
    expect(tables.every((t) => t.schema === database)).toBe(true);
    record("F1", `catálogo do banco de teste: ${tables.map((t) => `${t.nome}(${t.tipo})`).join(", ")}`);
  });

  it("returns the PK composed in index order, the view type and the columns with position", async () => {
    const pool = getMysqlPool(connectionFor(database));
    const tables = await listMysqlTables(pool, database);
    const customers = tables.find((t) => t.nome === "clientes")!;
    expect(customers.chavePrimaria).toEqual(["org", "id"]);
    expect(tables.find((t) => t.nome === "v_pedidos")!.tipo).toBe("view");
    const orders = tables.find((t) => t.nome === "pedidos")!;
    expect(orders.colunas.map((c) => c.nome)).toEqual(["id", "criado", "total", "foto", "nota"]);
    expect(orders.colunas.map((c) => c.posicao)).toEqual([1, 2, 3, 4, 5]);
    expect(typeof orders.colunas[0]!.nulavel).toBe("boolean");
  });

  it("another schema does not exist: describeTable returns null without consulting the server", async () => {
    const pool = getMysqlPool(connectionFor(database));
    await expect(describeMysqlTable(pool, database, "mysql", "user")).resolves.toBeNull();
  });
});

describe("reading against a real MySQL", () => {
  it("dates as text, bigint as text, decimal as text, binary to hex 0x", async () => {
    const pool = getMysqlPool(connectionFor(database));
    const r = await readMysqlTable(
      pool,
      database,
      order({ filtros: [{ coluna: "id", operador: "eq", valor: "9007199254740993" }] }),
      ALLOWED_ORDERS,
    );
    expect(r.linhas).toHaveLength(1);
    expect(r.linhas[0]).toMatchObject({
      id: "9007199254740993",
      criado: "2026-10-08 10:00:00",
      total: "12.50",
      foto: "0xdead",
    });
  });

  it("`contem` ignores case and spaces on both sides (CB 250 F Twister ← cb250)", async () => {
    const pool = getMysqlPool(connectionFor(database));
    const r = await readMysqlTable(
      pool,
      database,
      order({ filtros: [{ coluna: "nota", operador: "contem", valor: "cb250" }] }),
      ALLOWED_ORDERS,
    );
    expect(r.linhas).toHaveLength(1);
    const c = await readMysqlTable(
      pool,
      database,
      order({ filtros: [{ coluna: "nota", operador: "comeca_com", valor: "CB 2" }] }),
      ALLOWED_ORDERS,
    );
    expect(c.linhas).toHaveLength(1);
  });

  it("`in`, `nulo` and the order work and respect the limit", async () => {
    const pool = getMysqlPool(connectionFor(database));
    const two = await readMysqlTable(pool, database, order({ filtros: [{ coluna: "id", operador: "in", valor: ["2"] }] }), ALLOWED_ORDERS);
    expect(two.linhas.map((l) => l.nota)).toEqual(["João Silva"]);
    const nulo = await readMysqlTable(pool, database, order({ filtros: [{ coluna: "foto", operador: "nulo" }] }), ALLOWED_ORDERS);
    expect(nulo.linhas).toHaveLength(1);
    const one = await readMysqlTable(pool, database, order({ ordem: { coluna: "id" }, limite: 1 }), ALLOWED_ORDERS);
    expect(one.linhas.map((l) => l.id)).toEqual(["2"]);
  });

  it("accent and case: what the server does with 'joao' against 'João' (registered, not stated)", async () => {
    const pool = getMysqlPool(connectionFor(database));
    const contem = await readMysqlTable(pool, database, order({ filtros: [{ coluna: "nota", operador: "contem", valor: "joao" }] }), ALLOWED_ORDERS);
    const igual = await readMysqlTable(pool, database, order({ filtros: [{ coluna: "nota", operador: "eq", valor: "joão silva" }] }), ALLOWED_ORDERS);
    record("F8", `'joao' contem 'João Silva' → ${contem.linhas.length} linha(s); eq 'joão silva' (minúscula) → ${igual.linhas.length} linha(s) (collation padrão do servidor)`);
    expect(contem.linhas.length).toBeGreaterThanOrEqual(0);
  });
});

describe("read-only and crashes, against a real MySQL", () => {
  it("INSERT within the READ ONLY transaction is refused and nothing is written; the pool remains usable", async () => {
    const pool = getMysqlPool(connectionFor(database));
    await expect(queryMysql(pool, `insert into \`${database}\`.pedidos (id) values (?)`, [99])).rejects.toMatchObject({ errno: 1792 });
    const after = await queryMysql<{ n: number | string }>(pool, `select count(*) as n from \`${database}\`.pedidos`);
    expect(Number(after.rows[0]!.n)).toBe(2);
  });

  it("session locks are reset with each loan", async () => {
    const pool = getMysqlPool(connectionFor(database));
    for (let i = 0; i < 3; i++) {
      const r = await queryMysql<{ a: number | string; b: number | string }>(
        pool,
        "select @@session.max_execution_time as a, @@session.lock_wait_timeout as b",
      );
      expect([Number(r.rows[0]!.a), Number(r.rows[0]!.b)]).toEqual([10_000, 5]);
    }
  });

  it("a slow SELECT does not pass the time limit (logged: the way to fail is what the server decides)", async () => {
    const pool = getMysqlPool(connectionFor(database));
    const start = Date.now();
    let outcome = "terminou sem erro";
    try {
      const r = await queryMysql<Record<string, unknown>>(pool, "select sleep(25) as dormiu");
      outcome = `terminou sem erro, sleep devolveu ${JSON.stringify(r.rows[0])}`;
    } catch (err) {
      outcome = `erro ${shortError(err)}`;
    }
    const duration = Date.now() - start;
    record("C-tempo", `select sleep(25) com max_execution_time=10000 → ${outcome} em ${duration} ms`);
    expect(duration).toBeLessThan(20_000);
  }, 40_000);
});

describe("connection test and privilege warning, against a real MySQL", () => {
  async function newReader(grant: string): Promise<TestUser> {
    const u = await createUser(root, grant);
    users.push(u);
    return u;
  }

  it("user only-SELECT from ONE view: connects and DOES NOT warn", async () => {
    const u = await newReader(`select on \`${database}\`.v_pedidos`);
    const r = await testMysqlConnection(connectionFor(database, { usuario: u }));
    record("D5-1", `só-SELECT de uma view → ${JSON.stringify(r)}`);
    expect(r).toEqual({ ok: true });
  });

  it("user with SELECT on the entire bank: warns wide reading", async () => {
    const u = await newReader(`select on \`${database}\`.*`);
    const r = await testMysqlConnection(connectionFor(database, { usuario: u }));
    record("D5-2", `SELECT em banco.* → ${JSON.stringify(r)}`);
    expect(r.ok && r.aviso).toBe(BROAD_READ_NOTICE);
  });

  it("user who writes: warns writing", async () => {
    const u = await newReader(`select, insert on \`${database}\`.pedidos`);
    const r = await testMysqlConnection(connectionFor(database, { usuario: u }));
    record("D5-3", `SELECT+INSERT em uma tabela → ${JSON.stringify(r)}`);
    expect(r.ok && r.aviso).toContain(WRITE_NOTICE);
  });

  it("root (all powers): warns writing AND wide reading", async () => {
    const r = await testMysqlConnection(connectionFor(database));
    record("D5-4", `root → ${JSON.stringify(r)}`);
    expect(r.ok && r.aviso).toContain(WRITE_NOTICE);
    expect(r.ok && r.aviso).toContain(BROAD_READ_NOTICE);
  });

  it("wrong password: short failure without password", async () => {
    const r = await testMysqlConnection(connectionFor(database, { password: "senha-errada-xyz" }));
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain("senha-errada-xyz");
  });
});
