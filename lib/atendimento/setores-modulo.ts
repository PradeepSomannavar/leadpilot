import { fail } from "@/lib/api/wrappers";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Os setores de atendimento são MÓDULO OPCIONAL da instalação, desligado por
 * padrão (doc 213, `lib/instalacao/modulos.ts`).
 */
export async function seSetoresDesligado(requestId: string): Promise<Response | null> {
  if (await moduloLigado(createAdminClient(), "setores")) return null;
  return fail("not_found", "Not found.", 404, { requestId });
}
