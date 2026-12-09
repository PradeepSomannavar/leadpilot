import { randomUUID } from "node:crypto";
import { z } from "zod";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createClient } from "@/lib/supabase/server";
import { googleRpc } from "@/lib/calendar/google/sync-store";
import { ok, fail } from "@/lib/api/wrappers";
import { logger } from "@/lib/logger";
import { meetReason, withoutSecrets } from "@/lib/calendar/motivo-do-meet";
import { translate } from "@/lib/i18n/dicionario";
import { audit } from "@/lib/audit";

export async function meetingAction(
  req: Request,
  context: { params: Promise<{ id: string }> },
  action: "retry" | "deliver" | "resend",
) {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("agent", { requestId, resource: "agenda" });
  if (!auth.ok) return auth.response;
  const { id } = await context.params;
  const parsed = z
    .object({
      revision: z.string().regex(/^\d+$/),
      request_id: z.uuid().nullable(),
      conversation_id: z.uuid().optional(),
    })
    .strict()
    .safeParse(await req.json().catch(() => null));
  if (
    !z.uuid().safeParse(id).success ||
    !parsed.success ||
    // `resend` requires the conversation just like `deliver`: delivery has a
    // destination, and the person requesting a resend chooses where it goes.
    (action !== "retry" && !parsed.data.conversation_id)
  )
    return fail(
      "validation_failed",
      "Refresh the appointment and choose the destination conversation.",
      422,
      { requestId },
    );
  try {
    const changed = await googleRpc(await createClient(), "fn_meet_action", {
      p_org: auth.org.orgId,
      p_id: id,
      p_revision: parsed.data.revision,
      p_request: parsed.data.request_id,
      p_action: action,
      p_conversation: parsed.data.conversation_id ?? null,
    });
    if (changed)
      await audit({
        action: "agenda.meet_action_requested",
        organizationId: auth.org.orgId,
        actorUserId: auth.user.id,
        resourceType: "calendar_appointment",
        resourceId: id,
        requestId,
        metadata: { action },
      });
    return ok({ pending: true, changed: Boolean(changed) }, { requestId });
  } catch (error) {
    // The REAL REASON, derived from what the function chose to say.
    const reason = meetReason(error);
    // ⛔ NEVER PUT THE RAW MESSAGE IN THE LOG — it may contain the meeting LINK.
    // But removing it entirely also had a cost:
    logger.error("agenda.meet_action_failed", {
      requestId,
      action,
      code: reason.codigo,
      sqlstate:
        error && typeof error === "object" && "code" in error && error.code !== undefined
          ? String(error.code)
          : null,
      mensagem: withoutSecrets(error instanceof Error ? error.message : null),
    });
    return fail(reason.codigo, translate(reason.texto, auth.user.idioma), reason.status, {
      requestId,
    });
  }
}
