import { type Context, assertNoError } from "../seed-demo";

export async function seed(c: Context) {
  assertNoError(
    await c.db.from("ad_insights_connections").delete().eq("organization_id", c.org).eq("platform", "meta_ads"),
    "limpar conexão de leitura da Meta",
  );
}
