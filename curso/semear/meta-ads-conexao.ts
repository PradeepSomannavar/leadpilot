import { type Contexto, semErro } from "../semear-demonstracao";

export async function semear(c: Contexto) {
  semErro(
    await c.db.from("ad_insights_connections").delete().eq("organization_id", c.org).eq("platform", "meta_ads"),
    "limpar conexão de leitura da Meta",
  );
}
