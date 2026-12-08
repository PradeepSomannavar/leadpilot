import { type Context, assertNoError } from "../semear-demonstracao";

export async function seed(c: Context) {
  assertNoError(await c.db.from("voip_trunk_settings").delete().eq("organization_id", c.org), "limpar trunk SIP");
}
