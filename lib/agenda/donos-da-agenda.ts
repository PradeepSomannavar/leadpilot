/** QUEM tem agenda nesta organização — a lista de donos que a tela pergunta. */
import { isServiceRoleConfigured } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/** Os `user_id` com membership ativo na organização. */
export async function donosDaAgenda(
  organizationId: string,
): Promise<{ donos: string[]; erro: string | null }> {
  const client = isServiceRoleConfigured() ? createAdminClient() : await createClient();
  const { data, error } = await client
    .from("user_organizations")
    .select("user_id")
    .eq("organization_id", organizationId)
    // Revogado não tem agenda viva: perguntar pela ocupação dele gastaria uma
    // chamada por pessoa que não aparece em coluna nenhuma.
    .is("revoked_at", null);

  if (error) return { donos: [], erro: error.message };
  return { donos: (data ?? []).map((linha) => linha.user_id as string), erro: null };
}
