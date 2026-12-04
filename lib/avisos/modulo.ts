import { fail } from "@/lib/api/wrappers";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";


export async function seAvisosDesligado(requestId: string): Promise<Response | null> {
  if (await moduloLigado(createAdminClient(), "avisos")) return null;
  return fail("not_found", "Not found.", 404, { requestId });
}
