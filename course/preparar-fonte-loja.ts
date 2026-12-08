import { randomBytes } from "node:crypto";
import { isIP } from "node:net";
import path from "node:path";
import pg from "pg";
import { encryptPassword } from "../lib/external-db/credenciais";
import { validateDatabaseHost } from "../lib/external-db/guardas";
import { requireLocalDatabase } from "./seguranca";
import { testBenchContext } from "./semear-jornadas";
import { assertNoError } from "./semear-demonstracao";

const DATABASE = "curso_loja_demo", ROLE = "curso_loja_leitura";
const MARKER = "curso-jornadas:loja:v1";
const CONNECTION = "de100000-0000-4000-8000-000000000010";

export function requireSourceLan(host: string | undefined): string {
  if (!host || isIP(host) !== 4) throw new Error("defina CURSO_FONTE_HOST com o IPv4 LAN da bancada");
  const [a, b] = host.split(".").map(Number);
  if (!(a === 10 || (a === 172 && b! >= 16 && b! <= 31) || (a === 192 && b === 168))) {
    throw new Error("a fonte fictícia exige IPv4 LAN privado; loopback não é permitido pelo leitor");
  }
  return host;
}

async function main() {
  const ctx = await testBenchContext();
  const existing = await ctx.db.from("external_db_connections").select("organization_id").eq("id", CONNECTION).maybeSingle();
  assertNoError(existing, "conexão da fixture");
  if (existing.data && existing.data.organization_id !== ctx.org) throw new Error("ID da conexão pertence a outra organização");
  const host = requireSourceLan(process.env.CURSO_FONTE_HOST);
  const port = Number(process.env.CURSO_FONTE_PORT ?? "5432");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("porta da fonte inválida");
  const allowed = await validateDatabaseHost(host);
  if (!allowed.ok) throw new Error("host da fonte recusado pela política do aplicativo");
  const url = new URL(requireLocalDatabase(process.env.SUPABASE_DB_URL));
  const password = randomBytes(24).toString("hex");
  const encrypted = encryptPassword(password);
  const admin = new pg.Client({ connectionString: url.href });
  await admin.connect();
  try {
    const org = await admin.query("select id from public.organizations where id=$1", [ctx.org]);
    if (org.rowCount !== 1) throw new Error("Postgres local não corresponde à bancada Supabase");
    const database = await admin.query("select pg_get_userbyid(datdba)=current_user as dono, shobj_description(oid,'pg_database') as marcador from pg_database where datname=$1", [DATABASE]);
    const role = await admin.query("select shobj_description(oid,'pg_authid') as marcador, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls from pg_roles where rolname=$1", [ROLE]);
    if (database.rows[0] && (!database.rows[0].dono || database.rows[0].marcador !== MARKER)) throw new Error("banco existente sem ownership da fixture; nada foi alterado");
    if (role.rows[0] && (role.rows[0].marcador !== MARKER || ["rolsuper", "rolcreatedb", "rolcreaterole", "rolreplication", "rolbypassrls"].some((k) => role.rows[0][k]))) throw new Error("papel existente não pertence à fixture de leitura; nada foi alterado");
    const links = await admin.query("select 1 from pg_auth_members m join pg_roles r on r.oid=m.member where r.rolname=$1", [ROLE]);
    if (links.rowCount) throw new Error("papel da fixture herda outro papel; conexão recusada");
    if (!database.rowCount) {
      await admin.query(`create database ${DATABASE}`);
      await admin.query(`comment on database ${DATABASE} is '${MARKER}'`);
    }
    if (!role.rowCount) {
      await admin.query(`create role ${ROLE} login nosuperuser nocreatedb nocreaterole noreplication nobypassrls`);
      await admin.query(`comment on role ${ROLE} is '${MARKER}'`);
    }
    await admin.query(`alter role ${ROLE} password '${password}'`);
    url.pathname = `/${DATABASE}`;
    const source = new pg.Client({ connectionString: url.href });
    await source.connect();
    try {
      await source.query("begin");
      await source.query("create table if not exists public.pedidos (telefone text not null, pedido text primary key, produto text, situacao text, rastreio text)");
      await source.query(`insert into public.pedidos (telefone,pedido,produto,situacao,rastreio) values ($1,$2,$3,$4,$5),($6,$7,$8,$9,$10)
        on conflict(pedido) do update set telefone=excluded.telefone,produto=excluded.produto,situacao=excluded.situacao,rastreio=excluded.rastreio`,
      ["5511000000997", "CT-4729", "Mochila Horizonte", "Despachado", "RASTREIO-EXEMPLO-4729", "5511000000001", "CT-4730", "Barraca Caminho", "Em separação", "CONTROLE-DE-OUTRO-CLIENTE"]);
      await source.query(`grant connect on database ${DATABASE} to ${ROLE}`);
      await source.query(`grant usage on schema public to ${ROLE}`);
      await source.query(`revoke all on public.pedidos from ${ROLE}`);
      await source.query(`grant select on public.pedidos to ${ROLE}`);
      await source.query("analyze public.pedidos");
      await source.query("commit");
    } catch (e) { await source.query("rollback"); throw e; }
    finally { await source.end(); }
    assertNoError(await ctx.db.from("platform_config").upsert({ chave: "MODULO_BANCO_EXTERNO", valor: "ligado", eh_segredo: false, semeado_do_env: false, updated_by: ctx.pessoa.helena }, { onConflict: "chave" }), "recurso da fonte");
    assertNoError(await ctx.db.from("external_db_connections").upsert({ id: CONNECTION, organization_id: ctx.org,
      label: "Casa das Trilhas — pedidos (demonstração)", db_type: "postgres", host, port, database_name: DATABASE, username: ROLE, ...encrypted,
      ssl_mode: "disable", enabled: true, source_mode: "list", created_by: ctx.pessoa.helena, customer_key_kind: "phone", customer_key_column: "telefone",
      sources: [{ schema: "public", tabela: "pedidos", colunas: ["telefone", "pedido", "produto", "situacao", "rastreio"], descricao: "Pedidos fictícios da loja; leitura limitada ao cliente do atendimento." }],
    }, { onConflict: "id" }), "fonte fictícia");
    console.info("Fonte fictícia local preparada; senha aleatória somente cifrada na bancada.");
  } finally { await admin.end(); }
}
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  main().catch(() => { console.error("Preparação recusada. Confira destino local, ownership da fixture e configuração privada; nenhum segredo é exibido."); process.exitCode = 1; });
}
