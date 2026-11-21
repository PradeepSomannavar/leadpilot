/** QUEM PODE SER RESPONSÁVEL POR UMA TAREFA. */
import type { Db } from "@/lib/db";

export type VereditoDoResponsavel = "aceito" | "fora_da_equipe" | "falha_na_consulta";

export async function conferirResponsavel(
  db: Db,
  organizationId: string,
  userId: string,
): Promise<VereditoDoResponsavel> {
  try {
    const linha = await db.queryOne<{ user_id: string }>(
      `select user_id
         from user_organizations
        where organization_id = $1
          and user_id = $2
          and revoked_at is null
          and role <> 'viewer'
        limit 1`,
      [organizationId, userId],
    );

    return linha ? "aceito" : "fora_da_equipe";
  } catch {
    // Banco fora/inacessível é `falha_na_consulta`, nunca "aceito": a rota
    // traduz isso em 500 e a tarefa não é gravada com responsável duvidoso.
    return "falha_na_consulta";
  }
}
