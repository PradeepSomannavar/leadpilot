import { randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";

import mysql from "mysql2/promise";

import type { ExternalConnection, ModoTls } from "@/lib/external-db/types";

export const HOST = process.env.MYSQL_TEST_HOST ?? "127.0.0.1";
export const PORT = Number(process.env.MYSQL_TEST_PORT ?? "3306");
export const ROOT_PASSWORD = process.env.MYSQL_TEST_ROOT_PASSWORD ?? "";

export type Root = Awaited<ReturnType<typeof mysql.createConnection>>;

export async function connectAsRoot(): Promise<Root> {
  return mysql.createConnection({
    host: HOST,
    port: PORT,
    user: "root",
    password: ROOT_PASSWORD,
    ssl: { rejectUnauthorized: false },
    multipleStatements: false,
  });
}

export function suffix(): string {
  return randomUUID().replace(/-/g, "").slice(0, 8);
}

export async function createDatabase(root: Root, prefix: string): Promise<string> {
  const name = `${prefix}_${suffix()}`;
  await root.query(`create database \`${name}\` character set utf8mb4`);
  return name;
}

export async function dropDatabase(root: Root, name: string): Promise<void> {
  await root.query(`drop database if exists \`${name}\``).catch(() => undefined);
}

export interface TestUser {
  usuario: string;
  senha: string;
}


export async function createUser(root: Root, grant: string): Promise<TestUser> {
  const user = `u_${suffix()}`;
  const password = `S3nha-${suffix()}`;
  await root.query(`create user '${user}'@'%' identified by '${password}'`);
  await root.query(`grant ${grant} to '${user}'@'%'`);
  return { usuario: user, senha: password };
}

export async function dropUser(root: Root, u: TestUser): Promise<void> {
  await root.query(`drop user if exists '${u.usuario}'@'%'`).catch(() => undefined);
}


export function connectionFor(
  database: string,
  extra: Partial<ExternalConnection> & { usuario?: TestUser; sslMode?: ModoTls } = {},
): ExternalConnection {
  const { usuario: user, ...rest } = extra;
  return {
    id: `integracao-${suffix()}`,
    organizationId: "org-integracao",
    dbType: "mysql",
    label: "MySQL de integração",
    host: HOST,
    port: PORT,
    database: database,
    username: user?.usuario ?? "root",
    password: user?.senha ?? ROOT_PASSWORD,
    sslMode: "require",
    maxRows: 200,
    maxFilters: 20,
    maxResponseBytes: 30_000,
    chaveDoCliente: null,
    sourceMode: "all",
    fontes: [],
    versao: "integracao",
    ...rest,
  };
}


export function record(id: string, text: string): void {
  const row = `- **${id}** — ${text}`;
  console.info(`[medicao] ${row}`);
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) {
    try {
      appendFileSync(summary, `${row}\n`);
    } catch {
      // no summary (local run or locked file): the log is enough.
    }
  }
}

export function shortError(err: unknown): string {
  const e = err as { code?: string; errno?: number; message?: string };
  const code = [e.code, e.errno].filter((x) => x !== undefined).join("/");
  return `${code || "erro"}: ${(e.message ?? String(err)).split("\n", 1)[0]!.slice(0, 160)}`;
}
