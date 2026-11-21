import type { createAdminClient } from "@/lib/supabase/admin";

/** QUEM SAIU DA EMPRESA PARA DE TER A AGENDA LIDA. */
export async function apenasDeMembrosAtivos<T extends { organization_id: string; user_id: string }>(
  admin: ReturnType<typeof createAdminClient>,
  linhas: readonly T[],
): Promise<T[]> {
  if (linhas.length === 0) return [];

  const orgs = [...new Set(linhas.map((l) => l.organization_id))];
  const users = [...new Set(linhas.map((l) => l.user_id))];
  const { data, error } = await admin
    .from("user_organizations")
    .select("organization_id, user_id, revoked_at")
    .in("organization_id", orgs)
    .in("user_id", users);

  // Falha FECHADA: sem conseguir confirmar quem é membro, não sincroniza ninguém.
  if (error || !data) return [];

  const ativos = new Set(
    (data as { organization_id: string; user_id: string; revoked_at: string | null }[])
      .filter((v) => v.revoked_at === null)
      .map((v) => `${v.organization_id}:${v.user_id}`),
  );
  return linhas.filter((l) => ativos.has(`${l.organization_id}:${l.user_id}`));
}
