/**
 * Semente do módulo Google Agenda (Admin): não cria nada. Ela só GARANTE que a
 * instalação está sem o aplicativo do Google cadastrado, que é o estado que as …
 */
import { type Contexto, semErro } from "../semear-demonstracao";

export async function semear(c: Contexto) {
  const r = await c.db.from("platform_google_oauth").select("client_id, client_secret_encrypted").eq("id", 1).maybeSingle();
  semErro(r, "ler platform_google_oauth");
  const linha = r.data as { client_id: string | null; client_secret_encrypted: string | null } | null;
  if (linha && (linha.client_id || linha.client_secret_encrypted)) {
    semErro(
      await c.db.from("platform_google_oauth").update({ client_id: null, client_secret_encrypted: null }).eq("id", 1),
      "esvaziar platform_google_oauth",
    );
    console.info("admin-google: credencial do Google esvaziada");
  }
  console.info(`admin-google: linha do Google ${linha ? "existe" : "não existe"}`);
}
