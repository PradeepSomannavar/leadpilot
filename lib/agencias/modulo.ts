import { fail } from "@/lib/api/wrappers";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * A agência que administra clientes é MÓDULO OPCIONAL da instalação, desligado
 * de fábrica (doc 321, `lib/instalacao/modulos.ts`).
 */
export async function seAgenciasDesligado(requestId: string): Promise<Response | null> {
  if (await moduloLigado(createAdminClient(), "agencias")) return null;
  return fail("not_found", "Not found.", 404, { requestId });
}
