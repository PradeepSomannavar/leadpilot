/** GET /api/v1/ads/meta/accounts — the ad accounts the token can access. */
import { randomUUID } from "node:crypto";

import { requireRole } from "@/lib/auth/require-role";
import { listAccounts } from "@/lib/plataformas-de-anuncio/meta/insights";
import { readReadCredential } from "@/lib/plataformas-de-anuncio/credenciais-de-leitura";
import { ok } from "@/lib/api/wrappers";
import { createAdminClient } from "@/lib/supabase/admin";

import { failureResponse, noConnectionResponse } from "../_falha";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const requestId = randomUUID();

  const authz = await requireRole("manager", { requestId, resource: "ads_insights" });
  if (!authz.ok) return authz.response;
  const { org } = authz;

  // Admin client: `ad_insights_connections` has RLS enabled and ZERO policies
  // (0214). The session client would return an empty result without an error.
  const admin = createAdminClient();
  const credencial = await readReadCredential(admin, org.orgId, "meta_ads");
  if (!credencial.ok) return noConnectionResponse(credencial.motivo, { requestId });

  const accounts = await listAccounts(credencial.credencial.accessToken);
  if (!accounts.ok) return failureResponse(accounts.falha, accounts.detalhe, { requestId });

  return ok(
    {
      contas: accounts.dados,
      conta_padrao: credencial.credencial.contaPadrao,
    },
    { requestId },
  );
}
