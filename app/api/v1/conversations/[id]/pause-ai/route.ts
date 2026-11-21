import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/conversations/[id]/pause-ai — a pessoa assume o comando e o
 * atendimento automático para nesta conversa.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { registrarTrocaDeComando } from "@/lib/inbox/atividade-de-comando";
import { createClient } from "@/lib/supabase/server";
import type { Conversation } from "@/lib/types/messaging";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

/** O mesmo literal do handoff: `bot_silenced_until > now()` é sempre verdadeiro. */
const SILENCIO_DURAVEL = "infinity";
const MOTIVO = "Automation paused by the agent";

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
  const { user, org } = authz;

  const supabase = await createClient();

  // Client do REQUEST, nunca admin: é a policy `conversations_select` que aplica
  // o `visibility_mode`, e ler com service role aqui deixaria um agent fora de …
  const { data: convData, error: convErr } = await supabase
    .from("conversations")
    .select("id, contact_id, status, assigned_to_user_id, bot_silenced_until")
    .eq("id", id)
    .eq("organization_id", org.orgId)
    .maybeSingle();
  if (convErr) return fail("internal_error", convErr.message, 500, { requestId });
  if (!convData) return fail("not_found", t("Conversation not found."), 404, { requestId });

  const conv = convData as unknown as {
    id: string;
    contact_id: string | null;
    status: string;
    assigned_to_user_id: string | null;
    bot_silenced_until: string | null;
  };

  if (conv.status === "closed" || conv.status === "archived") {
    return fail(
      "state_conflict",
      t("This conversation is closed — there's no automatic support to pause."),
      409,
      { requestId },
    );
  }

  let assumiu = false;

  if (conv.assigned_to_user_id === null) {
    // Sem dono: quem pausa assume. Pela RPC, que grava o evento de atribuição na
    // MESMA transação e — desde a migration 0173 — já deixa o silêncio durável.
    const { data: atribuida, error: rpcErr } = await supabase.rpc("fn_conversation_assign", {
      p_organization_id: org.orgId,
      p_conversation_id: id,
      p_to_user_id: user.id,
      p_reason: "claim",
      p_expected_assignee: null,
      p_enforce_expected: true,
    });
    if (rpcErr) return fail("internal_error", rpcErr.message, 500, { requestId });
    if (!atribuida || (atribuida as unknown[]).length === 0) {
      return fail("state_conflict", t("Another agent just took over this conversation."), 409, {
        requestId,
      });
    }
    assumiu = true;
  }

  // Com dono (o próprio ou outro): só o silêncio. Não roubamos a conversa de
  // quem já a tem — pausar o automático e trocar o dono são gestos diferentes, e …
  const { data: atualizada, error: updErr } = await supabase
    .from("conversations")
    .update({ bot_silenced_until: SILENCIO_DURAVEL, last_handoff_reason: MOTIVO })
    .eq("id", id)
    .eq("organization_id", org.orgId)
    .select("id, contact_id, organization_id, status, assigned_to_user_id, bot_silenced_until")
    .maybeSingle();
  if (updErr) return fail("internal_error", updErr.message, 500, { requestId });
  if (!atualizada) return fail("not_found", t("Conversation not found."), 404, { requestId });

  const final = atualizada as unknown as Conversation;

  await audit({
    action: "conversation.ai_paused",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "conversation",
    resourceId: id,
    requestId,
    metadata: { assumiu_ao_pausar: assumiu },
  });

  // O log que aparece na TELA (invariante 3: log invisível é log morto). A
  // auditoria acima só `admin` lê; esta linha vai para o painel da conversa.
  await registrarTrocaDeComando({
    supabase,
    organizationId: org.orgId,
    conversationId: id,
    contactId: conv.contact_id,
    tipo: "conversation_ai_paused",
    actor: { type: "user", id: user.id, role: org.role },
    // Canônico em português: quem traduz é a LEITURA (`t(item.reason)`). Ver o
    // bloco "vocabulario de dominio persistido" em `lib/i18n/dicionario.ts`.
    motivo: assumiu ? "Took over the conversation and paused automatic support" : MOTIVO,
    payload: { assumiu_ao_pausar: assumiu },
  });

  return ok({ paused: true, assumiu_ao_pausar: assumiu, conversation: final }, { requestId });
}
