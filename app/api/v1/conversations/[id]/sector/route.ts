import { requireSupportWrite } from "@/lib/impersonate/support";
/** PUT /api/v1/conversations/[id]/sector — a conversation's QUEUE (migration 9062). */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { ApiError } from "@/lib/api/types";
import { fail, ok } from "@/lib/api/wrappers";
import { ifDepartmentsDisabled } from "@/lib/customer-service/sectors-module";
import { setConversationDepartment } from "@/lib/customer-service/sector-of-the-conversation";
import { requireRole } from "@/lib/auth/require-role";
import { conversationSectorSchema, validateRequest } from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function PUT(req: NextRequest, ctx: RouteContext): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;

  const moduleDisabled = await ifDepartmentsDisabled(requestId);
  if (moduleDisabled) return moduleDisabled;

  const authz = await requireRole("agent", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const orgId = authz.org.orgId; // trusted source (validated cookie), never the body

  let input;
  try {
    input = await validateRequest(conversationSectorSchema, req);
  } catch (error) {
    if (error instanceof ApiError) {
      return fail(error.code, error.message, error.status, {
        details: error.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    throw error;
  }

  // Write through the SESSION client: anyone who cannot see the conversation
  // cannot choose its queue (the usual RLS, with no exception for this route), and …
  const supabase = await createClient();
  const result = await setConversationDepartment({
    db: supabase,
    admin: createAdminClient(),
    organizationId: orgId,
    conversationId: id,
    sectorId: input.sector_id,
    origem: "manual",
    // People can always correct the classification, including one made by AI.
    sobrescreverSetorManual: true,
    ator: { tipo: "user", userId: authz.user.id },
    requestId,
    // Already checked above, before authorizing: we do not pay for the second query.
    moduloJaConferido: true,
  });

  if (!result.ok) {
    switch (result.motivo) {
      case "conversa_nao_encontrada":
        return fail("not_found", t("Conversation not found."), 404, { requestId });
      case "setor_inexistente":
        return fail("unprocessable_entity", t("Department doesn't exist in this organization."), 422, {
          requestId,
        });
      case "conversa_encerrada":
        return fail("conflict", t("The conversation is closed and no longer accepts a department."), 409, {
          requestId,
        });
      case "falha_ao_gravar":
        return fail("internal_error", result.mensagem, 500, { requestId });
      default:
        // `setor_manual_preservado`, `limpeza_nao_permitida` and `setores_desligados`
        // are not reachable from here: origin `manual` and module already checked.
        return fail("internal_error", result.mensagem, 500, { requestId });
    }
  }

  // Intentionally no `emit_event`: no screen follows the queue live in this
  // slice, and an event without a consumer is exactly what #3697 removed from …

  return ok({ id, sector_id: result.para, redistribuiu: result.redistribuiu }, { requestId });
}

/** GET /api/v1/conversations/[id]/sector — the conversation's current queue. */
export async function GET(_req: NextRequest, ctx: RouteContext): Promise<Response> {
  const requestId = randomUUID();
  const { id } = await ctx.params;

  const moduleDisabled = await ifDepartmentsDisabled(requestId);
  if (moduleDisabled) return moduleDisabled;

  const authz = await requireRole("agent", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const orgId = authz.org.orgId;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("conversations")
    .select("id, sector_id")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) return fail("internal_error", error.message, 500, { requestId });
  if (!data) return fail("not_found", "Conversation not found.", 404, { requestId });

  const sectorId = (data as { sector_id: string | null }).sector_id;
  if (!sectorId) return ok({ sector: null }, { requestId });

  const { data: sector } = await createAdminClient()
    .from("attendant_sectors")
    .select("id, name, schedule")
    .eq("organization_id", orgId)
    .eq("id", sectorId)
    .maybeSingle();

  return ok({ sector: sector ?? { id: sectorId, name: null, schedule: {} } }, { requestId });
}
