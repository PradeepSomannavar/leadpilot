/** GET /api/v1/ads/meta/accounts — as contas de anúncio que o token alcança. */
import { randomUUID } from "node:crypto";

import { requireRole } from "@/lib/auth/require-role";
import { listarContas } from "@/lib/plataformas-de-anuncio/meta/insights";
import { lerCredencialDeLeitura } from "@/lib/plataformas-de-anuncio/credenciais-de-leitura";
import { ok } from "@/lib/api/wrappers";
import { createAdminClient } from "@/lib/supabase/admin";

import { respostaDeFalha, respostaSemConexao } from "../_falha";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const requestId = randomUUID();

  const authz = await requireRole("manager", { requestId, resource: "ads_insights" });
  if (!authz.ok) return authz.response;
  const { org } = authz;

  // Admin client: `ad_insights_connections` tem RLS ligada e ZERO policies
  // (0214). Pelo client de sessão isto devolveria vazio, sem erro.
  const admin = createAdminClient();
  const credencial = await lerCredencialDeLeitura(admin, org.orgId, "meta_ads");
  if (!credencial.ok) return respostaSemConexao(credencial.motivo, { requestId });

  const contas = await listarContas(credencial.credencial.accessToken);
  if (!contas.ok) return respostaDeFalha(contas.falha, contas.detalhe, { requestId });

  return ok(
    {
      contas: contas.dados,
      conta_padrao: credencial.credencial.contaPadrao,
    },
    { requestId },
  );
}
