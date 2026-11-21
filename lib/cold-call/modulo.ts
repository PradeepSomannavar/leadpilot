import { fail } from "@/lib/api/wrappers";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * O Cold Call (#3933) é MÓDULO OPCIONAL da instalação, desligado por padrão
 * (`lib/instalacao/modulos.ts`).
 */
export async function seColdCallDesligado(requestId: string): Promise<Response | null> {
  if (await moduloLigado(createAdminClient(), "cold_call")) return null;
  return fail("not_found", "Not found.", 404, { requestId });
}
