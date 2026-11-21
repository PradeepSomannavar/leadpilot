import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/conversations/[id]/ia-com-dono — liga/desliga o modo "IA com o
 * dono" nesta conversa (#3967, fatia 1).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { roleAtLeast } from "@/lib/auth/types";
import {
  CHAVE_DA_IA_COM_DONO,
  metadataComModoIaComDono,
} from "@/lib/ai/elegibilidade/ia-com-dono";
import { createClient } from "@/lib/supabase/server";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Conversation } from "@/lib/types/messaging";

export const dynamic = "force-dynamic";

/** O mesmo literal do handoff e do `pause-ai`: `> now()` é sempre verdadeiro. */
const SILENCIO_DURAVEL = "infinity";

const Corpo = z.object({ ligado: z.boolean() });

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export async function POST(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;

  const authz = await requireRole("agent", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { user, org } = authz;

  const parse = Corpo.safeParse(await req.json().catch(() => null));
  if (!parse.success) {
    return fail("validation_failed", t("Invalid body."), 400, { requestId });
  }
  const { ligado } = parse.data;

  const supabase = await createClient();

  // Client do REQUEST, nunca admin: é a policy `conversations_select` que aplica
  // o `visibility_mode`.
  const { data: convData, error: convErr } = await supabase
    .from("conversations")
    .select(
      "id, contact_id, status, assigned_to_user_id, assignee_kind, bot_silenced_until, metadata, contacts:contact_id(force_human, ai_opt_out, is_blocked)",
    )
    .eq("id", id)
    .eq("organization_id", org.orgId)
    .maybeSingle();
  if (convErr) return fail("internal_error", convErr.message, 500, { requestId });
  if (!convData) return fail("not_found", t("Conversation not found."), 404, { requestId });

  type ContatoEmbed = { force_human: boolean | null; ai_opt_out: boolean | null; is_blocked: boolean | null };
  const conv = convData as unknown as {
    id: string;
    contact_id: string | null;
    status: string;
    assigned_to_user_id: string | null;
    assignee_kind: string | null;
    bot_silenced_until: string | null;
    metadata: unknown;
    contacts: ContatoEmbed | null;
  };

  // Conversa encerrada não tem atendimento — nem automático nem humano.
  if (conv.status === "closed" || conv.status === "archived") {
    return fail(
      "state_conflict",
      t("This conversation is closed — there is no automated attendance to turn on or off."),
      409,
      { requestId },
    );
  }

  if (ligado) {
    // Sem dono não há o que preservar: o modo existe para NÃO soltar o dono.
    if (conv.assigned_to_user_id === null) {
      return fail(
        "state_conflict",
        t("This conversation has no agent — take the conversation before turning on the AI with the owner."),
        409,
        { requestId },
      );
    }
    // A mesma régua de dono do `reactivate-bot` (#3436): pôr a IA para falar
    // numa conversa de outro atendente é decisão dele ou de um gerente para cima. …
    if (
      conv.assigned_to_user_id !== user.id &&
      !roleAtLeast(org.role, "manager")
    ) {
      return fail(
        "forbidden",
        t("This conversation belongs to another agent. Ask a manager or take over the conversation."),
        403,
        { requestId },
      );
    }
    // Trava do CONTATO: o modo não fura (ver o cabeçalho). Recusar é mais honesto
    // que aceitar e deixar a IA calada por `force_human`/`ai_opt_out`.
    if (conv.contacts?.force_human === true) {
      return fail("state_conflict", t("The contact is marked as human-required."), 409, {
        requestId,
      });
    }
    if (conv.contacts?.ai_opt_out === true) {
      return fail("state_conflict", t("The contact asked not to talk to the AI."), 409, {
        requestId,
      });
    }
    if (conv.contacts?.is_blocked === true) {
      return fail("state_conflict", t("The contact is blocked."), 409, { requestId });
    }
  }

  const metadata = metadataComModoIaComDono(conv.metadata, ligado);

  // O UPDATE é a lista COMPLETA do que o modo escreve. Nada de dono, fila,
  // contadores:
  const { data: atualizada, error: updErr } = await supabase
    .from("conversations")
    .update({
      metadata,
      bot_silenced_until: ligado ? null : SILENCIO_DURAVEL,
    })
    .eq("id", id)
    .eq("organization_id", org.orgId)
    .select(
      "id, contact_id, organization_id, status, assigned_to_user_id, assignee_kind, bot_silenced_until, metadata",
    )
    .maybeSingle();
  if (updErr) return fail("internal_error", updErr.message, 500, { requestId });
  if (!atualizada) return fail("not_found", t("Conversation not found."), 404, { requestId });

  const final = atualizada as unknown as Conversation;

  await audit({
    action: ligado ? "conversation.ai_with_owner_enabled" : "conversation.ai_with_owner_disabled",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "conversation",
    resourceId: id,
    requestId,
    metadata: {
      [CHAVE_DA_IA_COM_DONO]: ligado,
      dono: conv.assigned_to_user_id,
    },
  });

  // Log: só `audit()`. Este modo NÃO é troca de comando — ninguém entra, sai ou
  // muda de dono —, então ele não vira linha de `crm_lead_activities` ao lado de …
  return ok(
    {
      [CHAVE_DA_IA_COM_DONO]: ligado,
      dono_preservado: conv.assigned_to_user_id,
      conversation: final,
    },
    { requestId },
  );
}
