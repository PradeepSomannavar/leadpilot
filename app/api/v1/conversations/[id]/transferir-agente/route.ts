import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/conversations/[id]/transferir-agente — passa a conversa de um
 * agente de IA para outro, no MESMO número (#3770).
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

interface RouteCtx {
  params: Promise<{ id: string }>;
}

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Só o destino vem do corpo. O motivo é FIXO: quem chama esta rota é uma
// pessoa (`pedido_do_operador`);
const corpoSchema = z
  .object({
    agente_id: z.string().uuid(),
  })
  .strict();

/** Recusa da ação → status HTTP. Recusa não é falha: cada uma tem o seu. */
const STATUS_DA_RECUSA: Record<CodigoDeRecusaDaTransferencia, number> = {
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

export async function POST(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  // Autorização ANTES de validar o id: quem não pode transferir recebe 403, e
  // não descobre nada pelo formato do id.
  const authz = await requireRole("agent", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { user, org } = authz;

  const { id } = await ctx.params;
  if (!UUID_RX.test(id)) {
    return fail("invalid_request", "invalid id.", 400, { requestId });
  }

  let corpo: z.infer<typeof corpoSchema>;
  try {
    corpo = corpoSchema.parse(await req.json());
  } catch {
    return fail(
      "invalid_request",
      t("Provide the destination agent (agente_id)."),
      422,
      { requestId },
    );
  }

  const supabase = await createClient();

  // Client do REQUEST, nunca admin: quem não enxerga a conversa não a transfere.
  const { data: conversa, error: convErr } = await supabase
    .from("conversations")
    .select("id")
    .eq("id", id)
    .eq("organization_id", org.orgId)
    .maybeSingle();
  if (convErr) return fail("internal_error", convErr.message, 500, { requestId });
  if (!conversa) return fail("not_found", t("Conversation not found."), 404, { requestId });

  let resultado;
  try {
    resultado = await transferirAgenteDaConversa(getRequestPool(), {
      organizationId: org.orgId,
      conversationId: id,
      agenteDestinoId: corpo.agente_id,
      motivo: "pedido_do_operador",
      solicitadoPor: user.id,
    });
  } catch (err) {
    if (err instanceof TransferenciaDeAgenteRecusada) {
      const status = STATUS_DA_RECUSA[err.codigo];
      return fail(err.codigo, t(err.message), status, { requestId });
    }
    // `getRequestPool` sem SUPABASE_DB_URL é instalação sem caminho para o
    // banco do motor:
    if (process.env.SUPABASE_DB_URL === undefined || process.env.SUPABASE_DB_URL === "") {
      return fail(
        "unavailable",
        t("Handoff between AI agents is unavailable on this installation."),
        503,
        { requestId },
      );
    }
    throw err;
  }

  await audit({
    action: "conversation.ai_agent_transferred",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "conversation",
    resourceId: id,
    requestId,
    metadata: {
      agente_anterior_id: resultado.agenteAnteriorId,
      agente_id: resultado.agenteDestinoId,
      motivo: "pedido_do_operador",
      router_id: resultado.routerId,
    },
  });

  return ok(
    {
      agente_anterior_id: resultado.agenteAnteriorId,
      agente_id: resultado.agenteDestinoId,
      intent_name: resultado.intentName,
      router_id: resultado.routerId,
    },
    { requestId },
  );
}
