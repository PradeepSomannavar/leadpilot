/** Semente do módulo API Oficial da Meta (Admin): não cria nada. */
import pg from "pg";

import type { Contexto } from "../semear-demonstracao";
import { exigirBancoLocal } from "../seguranca";

export async function semear(c: Contexto) {
  const url = exigirBancoLocal(process.env.SUPABASE_DB_URL);
  const cli = new pg.Client({ connectionString: url });
  await cli.connect();
  try {
    const identidade = await cli.query("select id from public.organizations where id = $1", [c.org]);
    if (identidade.rowCount !== 1) throw new Error("admin-meta: Postgres direto não corresponde à bancada Supabase");
    const r = await cli.query("delete from public.platform_meta_app where id = 1");
    console.info(`admin-meta: App da Meta ${r.rowCount ? "apagado" : "já estava vazio"}`);
  } finally {
    await cli.end();
  }
}
