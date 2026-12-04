import type { Db } from "@/lib/db";

export type VereditoDoResponsavel = "aceito" | "fora_da_equipe" | "falha_na_consulta";

export async function conferirResponsavel(
  db: Db,
  organizationId: string,
  userId: string,
): Promise<VereditoDoResponsavel> {
  try {
    const row = await db.queryOne<{ user_id: string }>(
      `select user_id
         from user_organizations
        where organization_id = $1
          and user_id = $2
          and revoked_at is null
          and role <> 'viewer'
        limit 1`,
      [organizationId, userId],
    );

    return row ? "aceito" : "fora_da_equipe";
  } catch {
    return "falha_na_consulta";
  }
}
