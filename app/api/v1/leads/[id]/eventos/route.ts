/** GET /api/v1/leads/[id]/eventos — what the DATABASE recorded for this deal: */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** The only deal events that become in-app notifications — see `aviso-de-negocio.ts`. */
const EVENTOS_DO_AVISO = ["lead.assigned", "lead.won", "lead.lost"];

interface RouteParams {
  params: Promise<{ id: string }>;
}

interface LinhaDoEvento {
  organization_id?: unknown;
  event_type?: unknown;
  entity_id?: unknown;
  created_at?: unknown;
  payload?: unknown;
}

/** Raw row becomes `EventoDeNegocio`; malformed data becomes `null`. */
function reduzir(linha: LinhaDoEvento): {
  organization_id: string;
  event_type: string;
  entity_id: string | null;
  created_at: string;
  to_user_id: string | null;
} {
  const payload =
    linha.payload && typeof linha.payload === "object" && !Array.isArray(linha.payload)
      ? (linha.payload as Record<string, unknown>)
      : {};
  const para = payload.to_user_id;
  return {
    organization_id: typeof linha.organization_id === "string" ? linha.organization_id : "",
    event_type: typeof linha.event_type === "string" ? linha.event_type : "",
    entity_id: typeof linha.entity_id === "string" ? linha.entity_id : null,
    created_at: typeof linha.created_at === "string" ? linha.created_at : "",
    to_user_id: typeof para === "string" && para.length > 0 ? para : null,
  };
}

export async function GET(_req: NextRequest, { params }: RouteParams): Promise<Response> {
  const requestId = randomUUID();
  // viewer+: every member receiving deal realtime must be able to
  // ask whether the database attested a change for them.
  const authz = await requireRole("viewer", { requestId, resource: "leads" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { org } = authz;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) {
    return fail("not_found", t("Deal not found."), 404, { requestId });
  }

  const supabase = await createClient();
  const { data: lead } = await supabase
    .from("crm_leads")
    .select("id")
    .eq("id", id)
    .eq("organization_id", org.orgId)
    .maybeSingle();
  if (!lead) return fail("not_found", t("Deal not found."), 404, { requestId });

  try {
    const { data, error } = await supabase
      .from("event_log")
      .select("organization_id, event_type, entity_id, created_at, payload")
      // ACTIVE org from the session in SQL, not just RLS: a member of two orgs
      // would pass both policies, and the other org's event must not become a notification.
      .eq("organization_id", org.orgId)
      .eq("entity_kind", "lead")
      .eq("entity_id", id)
      .in("event_type", EVENTOS_DO_AVISO)
      // No clock window: matching the transaction is done by
      // `avisosDoBanco` (created_at x updated_at), and taking the latest
      // rows is enough to find this transaction's event.
      .order("created_at", { ascending: false })
      .limit(10);
    if (error) throw new Error(error.message);
    const eventos = (data ?? [])
      .map((linha) => reduzir(linha as LinhaDoEvento))
      .filter((evento) => evento.organization_id === org.orgId);
    return ok({ eventos }, { requestId });
  } catch (err) {
    logger.error("[leads/eventos] leitura falhou", {
      lead_id: id,
      organization_id: org.orgId,
      error: err instanceof Error ? err.message : String(err),
      requestId,
    });
    return fail("internal_error", t("Couldn't read the deal's events."), 500, { requestId });
  }
}
