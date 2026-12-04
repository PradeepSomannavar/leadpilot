import type { SupabaseClient } from "@supabase/supabase-js";

import { lerRegrasDeCliente } from "@/lib/contacts/regras-de-cliente";

export async function lerClientePelaAgenda(
  db: SupabaseClient,
  organizationId: string,
): Promise<boolean> {
  return (await lerRegrasDeCliente(db, organizationId)).pelaAgenda;
}
