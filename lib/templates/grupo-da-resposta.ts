/** O grupo que a resposta rápida vai receber é DA ORGANIZAÇÃO ATIVA? (#3245) */
import type { createClient } from "@/lib/supabase/server";

/** `true` quando o grupo existe na organização ativa (ou quando não há grupo). */
export async function grupoDaOrganizacao(
  db: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  grupoId: string | null | undefined,
): Promise<boolean> {
  if (grupoId === null || grupoId === undefined) return true;
  const { data, error } = await db
    .from("message_template_groups")
    .select("id")
    .eq("id", grupoId)
    .eq("organization_id", orgId)
    .maybeSingle();
  // Falha de leitura não vira "inválido": quem decide é quem chamou, e um 422
  // por erro de infraestrutura mandaria a pessoa "consertar" um dado correto.
  if (error) throw new Error("Error checking the quick reply's group.");
  return data !== null;
}
