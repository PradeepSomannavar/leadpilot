import type { NextResponse } from "next/server";

import { fail, type ApiError } from "@/lib/api/wrappers";
import { organizationCapabilities } from "@/lib/organization/capabilities";
import { createAdminClient } from "@/lib/supabase/admin";

export async function ifProposalsDisabled(
  organizationId: string,
  requestId: string,
): Promise<NextResponse<ApiError> | null> {
  const enabled = await organizationCapabilities(createAdminClient(), organizationId);
  if (enabled.includes("propostas")) return null;
  return fail("not_found", "Not found.", 404, { requestId });
}
