import type { Db } from "@/lib/db";

export type VereditoDaDemanda = "aceita" | "encerrada" | "fora_da_organizacao" | "falha_na_consulta";

export async function conferirDemanda(
  db: Db,
  organizationId: string,
  requestId: string,
): Promise<VereditoDaDemanda> {
  try {
    const request = await db.queryOne<{ id: string; fechada_em: string | Date | null }>(
      `select id, fechada_em
         from demandas
        where organization_id = $1
          and id = $2
        limit 1`,
      [organizationId, requestId],
    );

    if (!request) return "fora_da_organizacao";
    return request.fechada_em ? "encerrada" : "aceita";
  } catch {
    return "falha_na_consulta";
  }
}
