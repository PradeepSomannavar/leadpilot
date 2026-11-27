/**
 * GET/PUT /api/v1/channel-sessions/[id]/groups — this number's groups and each group's setting.
 * Managers or admins only. The organization comes from the authenticated session, never the body.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { alternarGrupo, criarDepsDeGrupos, definirIaDoGrupo, GrupoError, listarGruposDoNumero } from "@/lib/grupos/servico";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const idSchema = z.string().uuid();
/**
 * One PUT changes ONE of the two settings per group (#2729): `enabled` (include in the
 * inbox — affects the WhatsApp filter) or `ia_responde` (allow the AI to …
 */
const bodySchema = z
  .object({
    group_chat_id: z.string().regex(/^[\d-]+@g\.us$/),
    subject: z.string().max(200).nullable().optional(),
    enabled: z.boolean().optional(),
    ia_responde: z.boolean().optional(),
  })
  .refine((c) => c.enabled !== undefined || c.ia_responde !== undefined, {
    message: "the body must bring enabled or ia_responde",
  })
  .refine((c) => !(c.enabled !== undefined && c.ia_responde !== undefined), {
    message: "change one key at a time",
  });

const STATUS: Record<GrupoError["code"], number> = {
  sessao_nao_encontrada: 404,
  canal_sem_grupos: 409,
  filtro_nao_confirmado: 502,
  // #2729 — the AI setting exists only for a group that is already ON: without a queue row there is no
  // message of ours in the inbox, so there is nothing for the AI to reply to.
  grupo_desligado: 409,
};

function groupFailure(err: unknown, requestId: string): Response {
  if (err instanceof GrupoError) return fail(err.code, err.code, STATUS[err.code], { requestId });
  // The rest is transport: session not WORKING, provider unavailable, or missing
  // configuration.
  logger.warn("grupos: o transporte do canal não respondeu", {
    requestId,
    causa: err instanceof Error ? err.message : String(err),
  });
  return fail(
    "channel_unavailable",
    "This number's WhatsApp didn't respond. Check that it's connected and try again.",
    502,
    { requestId },
  );
}

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "channel_session_groups" });
  if (!authz.ok) return authz.response;
  const id = idSchema.safeParse((await ctx.params).id);
  if (!id.success) return fail("validation_error", "invalid id", 400, { requestId });
  try {
    const groups = await listarGruposDoNumero(criarDepsDeGrupos(createAdminClient()), {
      organizationId: authz.org.orgId,
      channelSessionId: id.data,
    });
    return ok(groups, { requestId });
  } catch (err) {
    return groupFailure(err, requestId);
  }
}

export async function PUT(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "channel_session_groups" });
  if (!authz.ok) return authz.response;
  const id = idSchema.safeParse((await ctx.params).id);
  const body = bodySchema.safeParse(await req.json().catch(() => null));
  if (!id.success || !body.success) return fail("validation_error", "invalid data", 400, { requestId });
  try {
    const deps = criarDepsDeGrupos(createAdminClient());
    // #2729 — the AI setting is checked FIRST because it is the exception: the body carries ONE
    // of the two (the schema rejects both together), and the organization always comes from …
    if (body.data.ia_responde !== undefined) {
      const r = await definirIaDoGrupo(deps, {
        organizationId: authz.org.orgId,
        channelSessionId: id.data,
        groupChatId: body.data.group_chat_id,
        iaResponde: body.data.ia_responde,
        actorUserId: authz.user.id,
        requestId,
      });
      return ok(r, { requestId });
    }
    const r = await alternarGrupo(deps, {
      organizationId: authz.org.orgId,
      channelSessionId: id.data,
      groupChatId: body.data.group_chat_id,
      subject: body.data.subject ?? null,
      ligar: body.data.enabled as boolean,
      actorUserId: authz.user.id,
      requestId,
    });
    return ok(r, { requestId });
  } catch (err) {
    return groupFailure(err, requestId);
  }
}
