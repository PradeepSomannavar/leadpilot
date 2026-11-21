/**
 * GET /api/v1/ai/cases/:id — detalhe do caso + timeline (spec 15 §7, Wave 5).
 * Read-only via PostgREST, org-scoped, 404 honesto.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { conversasVisiveisDosCasos, lerChamado } from "@/lib/escalacao/chamados";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(_req: NextRequest, { params }: RouteParams): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "agent_cases" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { org } = authz;
  const { id } = await params;

  let chamado;
  try {
    // O recorte é resolvido pelo cliente de SESSÃO e cobre só ESTE caso — não a
    // organização inteira.
    const visiveisPara = await conversasVisiveisDosCasos(await createClient(), org.orgId, {
      caseId: id,
    });
    chamado = await lerChamado(createAdminClient(), org.orgId, id, { visiveisPara });
  } catch (erro) {
    // Mesma correção da lista (ver o `catch` de `app/api/v1/ai/cases/route.ts`):
    logger.error("[ai/cases] falha ao carregar o caso", {
      requestId,
      organizationId: org.orgId,
      caseId: id,
      erro: erro instanceof Error ? erro.message : String(erro),
    });
    return fail("internal_error", t("Failed to load the case."), 500, { requestId });
  }
  if (!chamado) return fail("not_found", t("Case not found."), 404, { requestId });

  return ok(chamado, { requestId });
}
