/** GET /api/v1/cron/mcp-oauth-revogacao */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { recursoOcioso } from "@/lib/cron/piso-ocioso";
import { logger } from "@/lib/logger";
import { revogarVencidas } from "@/lib/mcp/servidor-externo/do-agente/revogacao";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/** O QUE RODA DEPOIS DO PORTÃO DO PISO OCIOSO (#3773), na ordem do arquivo. */
const PASSOS_DEPOIS_DO_PORTAO = [
  "try",
] as const;
void PASSOS_DEPOIS_DO_PORTAO;

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!autorizaCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }
  // O PISO OCIOSO (#3731): Sem credencial vencida não há revogação a fazer no terceiro.
  if (await recursoOcioso("mcp_a_revogar")) return ok({ pulado: "recurso_ocioso" }, { requestId });

  try {
    const resultado = await revogarVencidas(createAdminClient());
    return ok(resultado, { requestId });
  } catch (err) {
    logger.error("[mcp-oauth-revogacao] a rodada falhou", {
      request_id: requestId,
      error: err instanceof Error ? err.message : String(err),
    });
    return fail("internal_error", "The revocation round failed.", 500, { requestId });
  }
}
