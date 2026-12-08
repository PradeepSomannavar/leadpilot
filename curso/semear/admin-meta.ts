import pg from "pg";

import type { Context } from "../semear-demonstracao";
import { requireLocalDatabase } from "../seguranca";

export async function seed(c: Context) {
  const url = requireLocalDatabase(process.env.SUPABASE_DB_URL);
  const cli = new pg.Client({ connectionString: url });
  await cli.connect();
  try {
    const identity = await cli.query("select id from public.organizations where id = $1", [c.org]);
    if (identity.rowCount !== 1) throw new Error("admin-meta: Postgres direto não corresponde à bancada Supabase");
    const r = await cli.query("delete from public.platform_meta_app where id = 1");
    console.info(`admin-meta: App da Meta ${r.rowCount ? "apagado" : "já estava vazio"}`);
  } finally {
    await cli.end();
  }
}
