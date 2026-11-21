import type { SupabaseClient } from "@supabase/supabase-js";

import { lerRegrasDeCliente } from "@/lib/contacts/regras-de-cliente";

/** A regra "cliente pela agenda" está ligada nesta organização? — para o SERVIDOR. */
export async function lerClientePelaAgenda(
  db: SupabaseClient,
  organizationId: string,
): Promise<boolean> {
  return (await lerRegrasDeCliente(db, organizationId)).pelaAgenda;
}
