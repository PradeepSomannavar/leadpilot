import { type Context, assertNoError } from "../semear-demonstracao";

export async function seed(c: Context) {
  const r = await c.db.from("platform_smtp_settings").select("smtp_host, from_email, smtp_username, smtp_password_encrypted, from_name").eq("id", 1).maybeSingle();
  assertNoError(r, "ler platform_smtp_settings");
  const row = r.data as Record<string, string | null> | null;
  if (row && Object.values(row).some(Boolean)) {
    assertNoError(
      await c.db.from("platform_smtp_settings").update({
        smtp_host: null, smtp_port: 587, smtp_security: "starttls", smtp_username: null,
        smtp_password_encrypted: null, from_email: null, from_name: null,
      }).eq("id", 1),
      "esvaziar platform_smtp_settings",
    );
    console.info("admin-email: servidor de e-mail esvaziado");
  }
  console.info(`admin-email: linha do servidor ${row ? "existe" : "não existe"}`);
}
