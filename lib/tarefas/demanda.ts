/** A DEMANDA A QUE UMA TAREFA PODE SER PRESA (#2818). */
import type { Db } from "@/lib/db";

export type VereditoDaDemanda = "aceita" | "encerrada" | "fora_da_organizacao" | "falha_na_consulta";

export async function conferirDemanda(
  db: Db,
  organizationId: string,
  demandaId: string,
): Promise<VereditoDaDemanda> {
  try {
    const demanda = await db.queryOne<{ id: string; fechada_em: string | Date | null }>(
      `select id, fechada_em
         from demandas
        where organization_id = $1
          and id = $2
        limit 1`,
      [organizationId, demandaId],
    );

    if (!demanda) return "fora_da_organizacao";
    return demanda.fechada_em ? "encerrada" : "aceita";
  } catch {
    // Sem resposta do banco não há como afirmar que a demanda é desta
    // organização: falha FECHADA, e a rota traduz em 500.
    return "falha_na_consulta";
  }
}
