import { type Context, assertNoError } from "../semear-demonstracao";

export async function seed(c: Context) {
  assertNoError(
    await c.db.from("ad_insights_connections").delete().eq("organization_id", c.org).eq("platform", "meta_ads"),
    "limpar conexão de leitura da Meta",
  );
}
