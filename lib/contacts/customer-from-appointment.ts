import type { SupabaseClient } from "@supabase/supabase-js";

import { readCustomerRules } from "@/lib/contacts/customer-rules";

export async function readCustomerFromAddressBook(
  db: SupabaseClient,
  organizationId: string,
): Promise<boolean> {
  return (await readCustomerRules(db, organizationId)).pelaAgenda;
}
