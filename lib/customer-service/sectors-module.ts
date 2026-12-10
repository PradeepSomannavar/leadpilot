import { fail } from "@/lib/api/wrappers";
import { isModuleEnabled } from "@/lib/installation/modules";
import { createAdminClient } from "@/lib/supabase/admin";


export async function ifDepartmentsDisabled(requestId: string): Promise<Response | null> {
  if (await isModuleEnabled(createAdminClient(), "setores")) return null;
  return fail("not_found", "Not found.", 404, { requestId });
}
