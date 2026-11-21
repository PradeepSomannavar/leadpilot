import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/conversations/[id]/reactivate-bot */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { roleAtLeast } from "@/lib/auth/types";
import { devolverAtendimentoAoAgente } from "@/lib/escalacao/retomada";
import { createClient } from "@/lib/supabase/server";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export async function POST(_req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;

  const authz = await requireRole("agent", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { user: authUser, org: activeOrg } = authz;

  const supabase = await createClient();

  // #3436 — conversa que tem dono e o dono NÃO é quem pediu só volta ao agente
  // pela mão de um `manager` ou acima (ou de quem a assumir antes:
  const { data: donaDaConversa, error: erroDoDono } = await supabase
    .from("conversations")
    .select("assigned_to_user_id")
    .eq("id", id)
    .eq("organization_id", activeOrg.orgId)
    .maybeSingle();
  if (erroDoDono) {
    return fail("internal_error", t("Error validating conversation."), 500, { requestId });
  }
  if (!donaDaConversa) {
    return fail("not_found", t("Conversation not found."), 404, { requestId });
  }
  const dono =
    (donaDaConversa as { assigned_to_user_id: string | null } | null)?.assigned_to_user_id ?? null;
  if (dono !== null && dono !== authUser.id && !roleAtLeast(activeOrg.role, "manager")) {
    // Sem tocar no silêncio, no dono nem na autorização do contato:
    return fail(
      "forbidden",
      t("This conversation belongs to another agent. Ask a manager or take over the conversation."),
      403,
      { requestId },
    );
  }

  const resultado = await devolverAtendimentoAoAgente(
    {
      supabase,
      organizationId: activeOrg.orgId,
      actor: { type: "user", id: authUser.id, role: activeOrg.role },
      requestId,
    },
    { conversationId: id, expectedAssignee: dono },
  );

  if (!resultado.ok) {
    if (resultado.erro === "conversation_not_found") {
      return fail("not_found", t("Conversation not found."), 404, { requestId });
    }
    if (resultado.erro === "assignment_conflict") {
      return fail(
        "state_conflict",
        t("Someone just took over this conversation — reload and try again."),
        409,
        { requestId },
      );
    }
    // #2379: a marca permanente recusou ANTES de qualquer escrita — nada foi
    // devolvido, então a mensagem genérica abaixo ("Atendimento devolvido…") …
    if (resultado.erro === "contato_sempre_humano") {
      return fail(
        "state_conflict",
        t("This contact is marked as always human support. For the AI to handle it again, remove the mark on the contact's profile."),
        409,
        { requestId },
      );
    }
    if (resultado.erro === "contact_state_unreadable") {
      return fail(
        "internal_error",
        t("Could not check this conversation's contact — nothing was changed. Try again."),
        500,
        { requestId },
      );
    }
    // A devolução em si já aconteceu; o que falhou foi o sinal que retoma um
    // acompanhamento pausado. Repetir a chamada é seguro (tudo é idempotente).
    return fail(
      "internal_error",
      t("Support handed back, but the signal to resume follow-up failed — try again."),
      500,
      { requestId },
    );
  }

  return ok(
    {
      reactivated: true,
      // O que a pessoa fez vai junto: quem chamou consegue mostrar na tela que o
      // agente não voltou cego.
      continuidade: {
        houve_atendimento_humano: resultado.continuidade.houveAtendimentoHumano,
        resumo: resultado.continuidade.resumo,
        decisoes: resultado.continuidade.decisoes.length,
        notas: resultado.continuidade.notas.length,
      },
    },
    { requestId },
  );
}
