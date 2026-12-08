import { type Context, assertNoError } from "../semear-demonstracao";

export async function seed(c: Context) {
  assertNoError(
    await c.db.from("organizations").update({ cnpj: "41.287.556/0001-30", dpo_email: null, privacy_policy_url: null }).eq("id", c.org),
    "CNPJ da clínica",
  );
}
