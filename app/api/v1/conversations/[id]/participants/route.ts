import { requireSupportWrite } from "@/lib/impersonate/support";
/** /api/v1/conversations/[id]/participants — o ATENDIMENTO CONJUNTO (issue #2542). */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { audit, isServiceRoleConfigured } from "@/lib/audit";
import { ok, fail } from "@/lib/api/wrappers";
import { ApiError } from "@/lib/api/types";
import { requireRole, orgAtivaDaApi } from "@/lib/auth/require-role";
import { loadAuthUser } from "@/lib/auth/server";
import { traduzir } from "@/lib/i18n/dicionario";
import {
  convidarParticipanteSchema,
  removerParticipanteSchema,
  validateRequest,
} from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

/**
 * As colunas de conversa que a autorização usa, e SÓ elas. `assigned_to_user_id`
 * é o dono — a régua de "dono da conversa";
 */
const COLUNAS_DA_CONVERSA = "id, organization_id, contact_id, assigned_to_user_id, contacts:contact_id(is_personal)";

function ehConversaPessoal(conversa: unknown): boolean {
  return (conversa as { contacts?: { is_personal?: boolean } | null }).contacts?.is_personal === true;
}

export async function GET(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
  const { id } = await ctx.params;

  // SEM `requireRole` aqui: ele audita a negação, e a leitura da lista não é
  // decisão de papel — quem decide é a RLS de `conversations` (cabeçalho).
  const user = await loadAuthUser();
  if (!user) {
    return fail("unauthenticated", "Auth required.", 401, { requestId });
  }
  const t = (texto: string) => traduzir(texto, user.idioma);
  const ativa = await orgAtivaDaApi(user, requestId);
  if (!ativa.ok) return ativa.response;
  const orgId = ativa.org?.orgId;
  if (!orgId) {
    return fail("no_active_org", t("No active organization."), 403, { requestId });
  }
  if (!z.uuid().safeParse(id).success) return fail("not_found", t("Conversation not found."), 404, { requestId });

  if (!isServiceRoleConfigured()) {
    return fail("internal_error", t("Service unavailable right now."), 503, { requestId });
  }
  const admin = createAdminClient();

  // "Quem vê a conversa vê quem participa": a conversa é lida pelo cliente de
  // SESSÃO — a MESMA RLS do `GET /conversations/[id]` (`fn_can_view_conversation` …
  const supabase = await createClient();
  const { data: conv, error: convErr } = await supabase
    .from("conversations")
    .select(COLUNAS_DA_CONVERSA)
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (convErr) return fail("internal_error", convErr.message, 500, { requestId });
  if (!conv || ehConversaPessoal(conv)) return fail("not_found", t("Conversation not found."), 404, { requestId });

  const { data: participantes, error } = await admin
    .from("conversation_participants")
    .select("id, user_id, invited_by, joined_at")
    .eq("organization_id", orgId)
    .eq("conversation_id", id)
    .is("left_at", null)
    .order("joined_at", { ascending: true });
  if (error) return fail("internal_error", error.message, 500, { requestId });

  return ok({ participantes: participantes ?? [] }, { requestId });
}

export async function POST(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;

  const authz = await requireRole("agent", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const user = authz.user;
  const orgId = authz.org.orgId;
  if (!z.uuid().safeParse(id).success) return fail("not_found", t("Conversation not found."), 404, { requestId });

  let input;
  try {
    input = await validateRequest(convidarParticipanteSchema, req);
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.code, err.message, err.status, {
        details: err.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    throw err;
  }

  if (!isServiceRoleConfigured()) {
    return fail("internal_error", t("Service unavailable right now."), 503, { requestId });
  }
  const admin = createAdminClient();

  const { data: conv, error: convErr } = await admin
    .from("conversations")
    .select(COLUNAS_DA_CONVERSA)
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (convErr) return fail("internal_error", convErr.message, 500, { requestId });
  if (!conv || ehConversaPessoal(conv)) return fail("not_found", t("Conversation not found."), 404, { requestId });

  // Convida o DONO da conversa ou um gestor. A segunda chamada ao `requireRole`
  // é o caminho canônico de "manager ou acima" — nada de comparar rank aqui.
  if (conv.assigned_to_user_id !== user.id) {
    const gestor = await requireRole("manager", { requestId, resource: "conversations" });
    if (!gestor.ok) {
      return fail(
        "forbidden_role",
        t("Only the conversation owner or a manager can invite colleagues."),
        403,
        { requestId },
      );
    }
  }

  // O convidado tem de ser membro ativo `agent`+ da MESMA organização.
  const { data: membro, error: membroErr } = await admin
    .from("user_organizations")
    .select("role")
    .eq("organization_id", orgId)
    .eq("user_id", input.user_id)
    .is("revoked_at", null)
    .maybeSingle();
  if (membroErr) return fail("internal_error", membroErr.message, 500, { requestId });
  if (!membro || membro.role === "viewer") {
    return fail("unprocessable_entity", t("The destination isn't an agent in this organization."), 422, {
      requestId,
    });
  }

  // `upsert` no vínculo único (conversation_id, user_id): reentrar LIMPA o
  // `left_at` em vez de criar segunda linha. NÃO toca `conversations`.
  const { data, error } = await admin
    .from("conversation_participants")
    .upsert(
      {
        organization_id: orgId,
        conversation_id: id,
        user_id: input.user_id,
        invited_by: user.id,
        joined_at: new Date().toISOString(),
        left_at: null,
      },
      { onConflict: "conversation_id,user_id" },
    )
    .select("id, user_id, invited_by, joined_at, left_at")
    .maybeSingle();
  if (error) return fail("internal_error", error.message, 500, { requestId });

  await audit({
    action: "conversation.invited",
    actorUserId: user.id,
    organizationId: orgId,
    resourceType: "conversation",
    resourceId: id,
    requestId,
    metadata: { participant_user_id: input.user_id },
  });

  return ok({ participante: data }, { requestId, status: 201 });
}

export async function DELETE(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;

  const authz = await requireRole("agent", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const user = authz.user;
  const orgId = authz.org.orgId;
  if (!z.uuid().safeParse(id).success) return fail("not_found", t("Conversation not found."), 404, { requestId });

  let input;
  try {
    input = await validateRequest(removerParticipanteSchema, req);
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.code, err.message, err.status, {
        details: err.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    throw err;
  }

  if (!isServiceRoleConfigured()) {
    return fail("internal_error", t("Service unavailable right now."), 503, { requestId });
  }
  const admin = createAdminClient();

  const { data: conv, error: convErr } = await admin
    .from("conversations")
    .select(COLUNAS_DA_CONVERSA)
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (convErr) return fail("internal_error", convErr.message, 500, { requestId });
  if (!conv || ehConversaPessoal(conv)) return fail("not_found", t("Conversation not found."), 404, { requestId });

  // Sair da conversa é de quem participa; REMOVER um colega é do dono ou de um
  // gestor. O `user_id` do corpo decide o caso.
  const saida = input.user_id === user.id;
  if (!saida && conv.assigned_to_user_id !== user.id) {
    const gestor = await requireRole("manager", { requestId, resource: "conversations" });
    if (!gestor.ok) {
      return fail(
        "forbidden_role",
        t("Only the conversation owner or a manager can remove participants."),
        403,
        { requestId },
      );
    }
  }

  // Soft delete: `left_at` tira o ACESSO (o `exists` da policy de conversas
  // filtra `left_at is null`) sem apagar o fato de a participação ter existido.
  const { data: encerradas, error } = await admin
    .from("conversation_participants")
    .update({ left_at: new Date().toISOString() })
    .eq("organization_id", orgId)
    .eq("conversation_id", id)
    .eq("user_id", input.user_id)
    .is("left_at", null)
    .select("id");
  if (error) return fail("internal_error", error.message, 500, { requestId });

  const removidos = encerradas?.length ?? 0;
  if (removidos > 0) {
    await audit({
      action: "conversation.participant_removed",
      actorUserId: user.id,
      organizationId: orgId,
      resourceType: "conversation",
      resourceId: id,
      requestId,
      metadata: { participant_user_id: input.user_id, saiu_sozinho: saida },
    });
  }

  return ok({ removidos }, { requestId });
}
