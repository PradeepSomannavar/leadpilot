import { type Context, requireValue, assertNoError } from "../semear-demonstracao";

const MARCOS = { email: "marcos.teixeira@clinicabemviver.com.br", nome: "Marcos Teixeira" };

export async function seed(c: Context) {
  const { db, pessoa: person } = c;

  const r = await db.auth.admin.listUsers({ perPage: 1000 });
  if (r.error) throw new Error(`listUsers: ${r.error.message}`);
  let marcos = r.data.users.find((u) => u.email === MARCOS.email)?.id;
  if (!marcos) {
    const newValue = await db.auth.admin.createUser({
      email: MARCOS.email, password: crypto.randomUUID(), email_confirm: true, user_metadata: { full_name: MARCOS.nome },
    });
    if (newValue.error || !newValue.data.user) throw new Error(`createUser Marcos: ${newValue.error?.message ?? "sem usuário"}`);
    marcos = newValue.data.user.id;
  }

  const helena = requireValue(
    await db.from("platform_admins").select("granted_at").eq("user_id", person.helena).single(),
    "concessão da Helena",
  ) as { granted_at: string };
  const start = new Date(helena.granted_at).getTime();
  const at = (fraction: number) => new Date(start + (Date.now() - start) * fraction).toISOString();

  assertNoError(await db.from("platform_admins").upsert([
    {
      user_id: marcos, granted_by: person.helena, granted_at: at(0.2), scope: "full", mfa_required: false,
      reason: "Suporte de TI da clínica", revoked_at: at(0.6), revoked_by: person.helena, revoke_reason: "Saiu da clínica",
    },
    {
      user_id: person.carlos, granted_by: person.helena, granted_at: at(0.8), scope: "support_readonly", mfa_required: true,
      reason: "Acompanhar o painel, sem alterar nada", revoked_at: null, revoked_by: null, revoke_reason: null,
    },
  ], { onConflict: "user_id" }), "platform_admins de exemplo");
}
