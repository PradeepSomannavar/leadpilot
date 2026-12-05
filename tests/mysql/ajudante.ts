import { randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";

import mysql from "mysql2/promise";

import type { ExternalConnection, ModoTls } from "@/lib/external-db/types";

export const HOST = process.env.MYSQL_TEST_HOST ?? "127.0.0.1";
export const PORTA = Number(process.env.MYSQL_TEST_PORT ?? "3306");
export const SENHA_ROOT = process.env.MYSQL_TEST_ROOT_PASSWORD ?? "";

export type Root = Awaited<ReturnType<typeof mysql.createConnection>>;

export async function conectarComoRoot(): Promise<Root> {
  return mysql.createConnection({
    host: HOST,
    port: PORTA,
    user: "root",
    password: SENHA_ROOT,
    ssl: { rejectUnauthorized: false },
    multipleStatements: false,
  });
}

export function sufixo(): string {
  return randomUUID().replace(/-/g, "").slice(0, 8);
}

export async function novoBanco(root: Root, prefix: string): Promise<string> {
  const name = `${prefix}_${sufixo()}`;
  await root.query(`create database \`${name}\` character set utf8mb4`);
  return name;
}

export async function apagarBanco(root: Root, name: string): Promise<void> {
  await root.query(`drop database if exists \`${name}\``).catch(() => undefined);
}

export interface UsuarioDeTeste {
  usuario: string;
  senha: string;
}


export async function criarUsuario(root: Root, grant: string): Promise<UsuarioDeTeste> {
  const user = `u_${sufixo()}`;
  const password = `S3nha-${sufixo()}`;
  await root.query(`create user '${user}'@'%' identified by '${password}'`);
  await root.query(`grant ${grant} to '${user}'@'%'`);
  return { usuario: user, senha: password };
}

export async function apagarUsuario(root: Root, u: UsuarioDeTeste): Promise<void> {
  await root.query(`drop user if exists '${u.usuario}'@'%'`).catch(() => undefined);
}


export function conexaoDe(
  database: string,
  extra: Partial<ExternalConnection> & { usuario?: UsuarioDeTeste; sslMode?: ModoTls } = {},
): ExternalConnection {
  const { usuario: user, ...rest } = extra;
  return {
    id: `integracao-${sufixo()}`,
    organizationId: "org-integracao",
    dbType: "mysql",
    label: "MySQL de integração",
    host: HOST,
    port: PORTA,
    database: database,
    username: user?.usuario ?? "root",
    password: user?.senha ?? SENHA_ROOT,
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


export function registrar(id: string, text: string): void {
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

export function erroCurto(err: unknown): string {
  const e = err as { code?: string; errno?: number; message?: string };
  const code = [e.code, e.errno].filter((x) => x !== undefined).join("/");
  return `${code || "erro"}: ${(e.message ?? String(err)).split("\n", 1)[0]!.slice(0, 160)}`;
}
