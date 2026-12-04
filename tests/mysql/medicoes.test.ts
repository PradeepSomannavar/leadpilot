import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import mysql from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  configMysql,
  consultarMysql,
  fecharTodosOsPoolsMysql,
  obterPoolMysql,
} from "@/lib/external-db/dialetos/mysql/conexao";
import { listarTabelasMysql } from "@/lib/external-db/dialetos/mysql/introspeccao";
import type { ModoTls } from "@/lib/external-db/types";

import {
  apagarBanco,
  apagarUsuario,
  conectarComoRoot,
  conexaoDe,
  criarUsuario,
  erroCurto,
  novoBanco,
  registrar,
  type Root,
  type UsuarioDeTeste,
} from "./ajudante";

let root: Root;
let database: string;
const users: UsuarioDeTeste[] = [];

beforeAll(async () => {
  root = await conectarComoRoot();
  database = await novoBanco(root, "medicao");
});

afterAll(async () => {
  await fecharTodosOsPoolsMysql();
  for (const u of users) await apagarUsuario(root, u);
  await apagarBanco(root, database);
  await root.end().catch(() => undefined);
});

describe("C1a — START TRANSACTION READ ONLY in a MyISAM table", () => {
  it("records whether the server refused or recorded", async () => {
    await root.query(`create table \`${database}\`.t_myisam (id int) engine=MyISAM`);
    await root.query(`create table \`${database}\`.t_innodb (id int) engine=InnoDB`);
    const pool = obterPoolMysql(conexaoDe(database));
    const result: string[] = [];
    for (const table of ["t_innodb", "t_myisam"]) {
      let outcome: string;
      try {
        await consultarMysql(pool, `insert into \`${database}\`.\`${table}\` values (1)`);
        outcome = "INSERT passou sem erro";
      } catch (err) {
        outcome = `INSERT recusado (${erroCurto(err)})`;
      }
      const [rows] = (await root.query(`select count(*) as n from \`${database}\`.\`${table}\``)) as unknown as [Array<{ n: number }>];
      result.push(`${table}: ${outcome}; linhas gravadas = ${rows[0]!.n}`);
    }
    registrar("C1a", result.join(" | "));
    expect(result).toHaveLength(2);
  });
});

describe("C1b — LOAD DATA LOCAL INFILE with and without the -LOCAL_FILES flag", () => {
  it("records what each setting does with the local file request", async () => {
    await root.query("set global local_infile = 1");
    await root.query(`create table \`${database}\`.t_c1b (linha text)`);
    const dir = mkdtempSync(join(tmpdir(), "c1b-"));
    const file = join(dir, "segredo.txt");
    writeFileSync(file, "conteudo-da-maquina-do-cliente\n");
    const sql = `load data local infile '${file}' into table \`${database}\`.t_c1b`;
    const base = configMysql(conexaoDe(database));

    const report: string[] = [];
    for (const [label, options] of [
      ["com -LOCAL_FILES (a nossa configuração)", base],
      ["SEM a flag (controle)", { ...base, flags: [] as string[] }],
    ] as const) {
      const c = await mysql.createConnection({ ...options, database: database });
      let outcome: string;
      try {
        await c.query(sql);
        outcome = "o servidor aceitou o LOAD DATA LOCAL";
      } catch (err) {
        outcome = `recusado (${erroCurto(err)})`;
      }
      const [rows] = (await c.query(`select count(*) as n from t_c1b`)) as unknown as [Array<{ n: number }>];
      await c.query("delete from t_c1b").catch(() => undefined);
      await c.end();
      report.push(`${label}: ${outcome}; linhas carregadas = ${rows[0]!.n}`);
    }
    registrar("C1b", report.join(" | "));
    expect(report).toHaveLength(2);
  });
});

describe("C1c — what mysql2 does in each TLS mode", () => {
  it("records, for each mode, connects, encrypts and the error when it fails", async () => {
    const modes: ModoTls[] = ["disable", "prefer", "require", "verify-ca", "verify-full"];
    const rows: string[] = [];
    for (const modo of modes) {
      const cfg = configMysql(conexaoDe(database, { sslMode: modo }));
      let outcome: string;
      try {
        const c = await mysql.createConnection({ ...cfg, database: database });
        const [rs] = (await c.query("show session status like 'Ssl_cipher'")) as unknown as [Array<{ Value: string }>];
        outcome = `conectou; Ssl_cipher=${rs[0]?.Value ? rs[0].Value : "(vazio: sem TLS)"}`;
        await c.end();
      } catch (err) {
        outcome = `falhou (${erroCurto(err)})`;
      }
      rows.push(`${modo} (opção ssl ${"ssl" in cfg ? "presente" : "OMITIDA"}) → ${outcome}`);
    }
    registrar("C1c", rows.join(" | "));
    expect(rows).toHaveLength(modes.length);
  });
});

describe("C1d — waiting for metadata lock (ALTER TABLE hanging in the client database)", () => {
  it("records how long the SELECT waits and with what error, with max_execution_time=10 s and lock_wait_timeout=5 s", async () => {
    await root.query(`create table \`${database}\`.t_mdl (id int) engine=InnoDB`);
    await root.query(`insert into \`${database}\`.t_mdl values (1)`);
    const a = await conectarComoRoot();
    const b = await conectarComoRoot();
    await a.query("start transaction");
    await a.query(`select * from \`${database}\`.t_mdl`);
    const alter = b.query(`alter table \`${database}\`.t_mdl add column x int`).catch((e) => e);
    await new Promise((r) => setTimeout(r, 800));

    const pool = obterPoolMysql(conexaoDe(database));
    const start = Date.now();
    let outcome = "o SELECT terminou sem erro";
    try {
      await consultarMysql(pool, `select * from \`${database}\`.t_mdl`);
    } catch (err) {
      outcome = `o SELECT falhou (${erroCurto(err)})`;
    }
    const duration = Date.now() - start;
    await a.query("commit");
    await alter;
    await a.end();
    await b.end();
    registrar("C1d", `${outcome} depois de ${duration} ms esperando atrás do ALTER`);
    expect(duration).toBeLessThan(25_000);
  }, 60_000);
});

describe("C1f — cost of the catalog in a 'WordPress-like' database (many tables and columns)", () => {
  it("records the time of listingTables with 300 tables × 30 columns", async () => {
    const nameColumns = Array.from({ length: 30 }, (_, i) => `c${i} varchar(40)`).join(", ");
    const nameOfDatabase = await novoBanco(root, "wp");
    try {
      for (let i = 0; i < 300; i++) {
        await root.query(`create table \`${nameOfDatabase}\`.wp_t${i} (id bigint not null primary key, ${nameColumns})`);
      }
      const pool = obterPoolMysql(conexaoDe(nameOfDatabase));
      const start = Date.now();
      const tables = await listarTabelasMysql(pool, nameOfDatabase);
      const duration = Date.now() - start;
      const columns = tables.reduce((s, t) => s + t.colunas.length, 0);
      registrar("C1f", `listarTabelas: ${tables.length} tabelas, ${columns} colunas, ${duration} ms`);
      expect(tables).toHaveLength(300);
      expect(duration).toBeLessThan(60_000);
    } finally {
      await apagarBanco(root, nameOfDatabase);
    }
  }, 180_000);
});

describe("C1g — Does the catalog respect user privileges?", () => {
  it("records what a SELECT-only user of ONE view sees in the catalog", async () => {
    await root.query(`create table \`${database}\`.privada (id int, segredo varchar(20))`);
    await root.query(`create table \`${database}\`.publica (id int, nome varchar(20))`);
    await root.query(`create view \`${database}\`.v_publica as select id, nome from \`${database}\`.publica`);
    const u = await criarUsuario(root, `select on \`${database}\`.v_publica`);
    users.push(u);
    const pool = obterPoolMysql(conexaoDe(database, { usuario: u }));
    const tables = await listarTabelasMysql(pool, database);
    registrar("C1g", `o usuário só-SELECT da view v_publica enxerga no catálogo: [${tables.map((t) => t.nome).join(", ")}]`);
    expect(Array.isArray(tables)).toBe(true);
  });
});
