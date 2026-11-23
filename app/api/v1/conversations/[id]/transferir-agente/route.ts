import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/conversations/[id]/transferir-agente — moves the conversation from
 * one AI agent to another, on the SAME number (#3770).
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import {
  TransferenciaDeAgenteRecusada,
  transferirAgenteDaConversa,
  type CodigoDeRecusaDaTransferencia,
} from "@/lib/agent-engine/agent/transferir-agente";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Only the destination comes from the body. The reason is FIXED: whoever calls
// this route is a person (`pedido_do_operador`);
const bodySchema = z
  .object({
    agente_id: z.string().uuid(),
  })
  .strict();

/** Action refusal → HTTP status. A refusal is not a failure: each one has its own. */
const REFUSAL_STATUS: Record<CodigoDeRecusaDaTransferencia, number> = {
  conversa_nao_encontrada: 404,
  agente_inexistente: 422,
  sem_roteador: 409,
  roteador_sem_sticky: 409,
  roteador_por_remetente: 409,
  conversa_de_campanha: 409,
  agente_pausado: 409,
  agente_fora_do_roteador: 409,
  ja_esta_no_agente: 409,
};

export async function POST(req: NextRequest, ctx: RouteContext): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  // Authorization BEFORE validating the id: whoever cannot transfer gets 403,
  // and learns nothing from the id's shape.
  const authz = await requireRole("agent", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { user, org } = authz;

  const { id } = await ctx.params;
  if (!UUID_RX.test(id)) {
    return fail("invalid_request", "invalid id.", 400, { requestId });
  }

  let body: z.infer<typeof bodySchema>;
  try {
    body = bodySchema.parse(await req.json());
  } catch {
    return fail(
      "invalid_request",
      t("Provide the destination agent (agente_id)."),
      422,
      { requestId },
    );
  }

  const supabase = await createClient();

  // The REQUEST client, never admin: whoever cannot see the conversation cannot transfer it.
  const { data: conversation, error: conversationError } = await supabase
    .from("conversations")
    .select("id")
    .eq("id", id)
    .eq("organization_id", org.orgId)
    .maybeSingle();
  if (conversationError) return fail("internal_error", conversationError.message, 500, { requestId });
  if (!conversation) return fail("not_found", t("Conversation not found."), 404, { requestId });

  let result;
  try {
    result = await transferirAgenteDaConversa(getRequestPool(), {
      organizationId: org.orgId,
      conversationId: id,
      agenteDestinoId: body.agente_id,
      motivo: "pedido_do_operador",
      solicitadoPor: user.id,
    });
  } catch (error) {
    if (error instanceof TransferenciaDeAgenteRecusada) {
      const status = REFUSAL_STATUS[error.codigo];
      return fail(error.codigo, t(error.message), status, { requestId });
    }
    // `getRequestPool` without SUPABASE_DB_URL is an installation with no path to
    // the engine database:
    if (process.env.SUPABASE_DB_URL === undefined || process.env.SUPABASE_DB_URL === "") {
      return fail(
        "unavailable",
        t("Handoff between AI agents is unavailable on this installation."),
        503,
        { requestId },
      );
    }
    throw error;
  }

  await audit({
    action: "conversation.ai_agent_transferred",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "conversation",
    resourceId: id,
    requestId,
    metadata: {
      agente_anterior_id: result.agenteAnteriorId,
      agente_id: result.agenteDestinoId,
      motivo: "pedido_do_operador",
      router_id: result.routerId,
    },
  });

  return ok(
    {
      agente_anterior_id: result.agenteAnteriorId,
      agente_id: result.agenteDestinoId,
      intent_name: result.intentName,
      router_id: result.routerId,
    },
    { requestId },
  );
}
