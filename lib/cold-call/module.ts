import { fail } from "@/lib/api/wrappers";
import { isModuleEnabled } from "@/lib/installation/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

export async function ifColdCallDisabled(requestId: string): Promise<Response | null> {
  if (await isModuleEnabled(createAdminClient(), "cold_call")) return null;
  return fail("not_found", "Not found.", 404, { requestId });
}
