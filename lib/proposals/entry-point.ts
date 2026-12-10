/**
 * A porta das rotas de proposta: com a capacidade desligada na organização, a
 * rota não existe para ela — 404, o mesmo desfecho de `seModuloDesligado` …
 */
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
