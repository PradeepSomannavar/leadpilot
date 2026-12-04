

import pg from "pg";
import { pgComoSupabase } from "../pg-como-supabase";
export function novaConexaoDeCadencias(): pg.Client {
  const port = Number(process.env.TEST_DB_PORT);
  if (!process.env.TEST_DB_CONTAINER || !Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("cadencias_exige_banco_descartavel_do_harness");
  return new pg.Client({ host: "127.0.0.1", port: port, user: "postgres", password: "postgres", database: "postgres" });
}
export function adminEmConexao(client: pg.Client, hooks: { antes?: (sql: string, values: unknown[]) => Promise<void>; depois?: (sql: string, values: unknown[]) => Promise<void> } = {}) {
  const transport = { query: async (sql: string, values: unknown[] = []) => {
    await hooks.antes?.(sql, values);
    const result = await client.query(sql, values);
    await hooks.depois?.(sql, values);
    return result;
  } };
  return pgComoSupabase(transport as unknown as pg.Pool);
}
export function barreira() {
  let release!: () => void;
  const promise = new Promise<void>((r) => { release = r; });
  return { promessa: promise, liberar: release };
}
export async function ateCondicao(condition: () => Promise<boolean>, message: string) {
  const limit = Date.now() + 5000;
  while (Date.now() < limit) { if (await condition()) return; await new Promise((r) => setTimeout(r, 20)); }
  throw new Error(message);
}

export async function esperarBarreira(b: ReturnType<typeof barreira>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { await Promise.race([b.promessa, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("barreira_de_concorrencia_nao_alcancada")), 5000); })]); }
  finally { if (timer) clearTimeout(timer); }
}

export function sessaoEmConexao(client: pg.Client, userId: () => string) {
  const transport = { query: async (sql: string, values: unknown[] = []) => {
    await client.query("begin");
    try {
      await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: userId(), role: "authenticated" })]);
      await client.query("set local role authenticated");
      const result = await client.query(sql, values);
      await client.query("commit");
      return result;
    } catch (error) { await client.query("rollback"); throw error; }
  } };
  return pgComoSupabase(transport as unknown as pg.Pool);
}

export function sqlDestinatarioDaInscricao(registration: string): string {
  return `with d as (insert into public.email_cadence_recipients(organization_id,email_hash,contact_id,enrollment_id)
    select e.organization_id, public.fn_cadencia_hash_do_email(e.organization_id, c.email), e.contact_id, e.id
      from public.email_cadence_enrollments e join public.contacts c on c.id=e.contact_id and c.organization_id=e.organization_id
     where e.id='${registration}' returning id) select id from d;`;
}
