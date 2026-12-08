import { type Context, assertNoError } from "../semear-demonstracao";

export async function seed(c: Context) {
  const r = await c.db.from("platform_google_oauth").select("client_id, client_secret_encrypted").eq("id", 1).maybeSingle();
  assertNoError(r, "ler platform_google_oauth");
  const row = r.data as { client_id: string | null; client_secret_encrypted: string | null } | null;
  if (row && (row.client_id || row.client_secret_encrypted)) {
    assertNoError(
      await c.db.from("platform_google_oauth").update({ client_id: null, client_secret_encrypted: null }).eq("id", 1),
      "esvaziar platform_google_oauth",
    );
    console.info("admin-google: credencial do Google esvaziada");
  }
  console.info(`admin-google: linha do Google ${row ? "existe" : "não existe"}`);
}
