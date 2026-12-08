import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { readChannelArchive, saveChannelArchive } from "@/lib/channels/acervo-do-historico";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

/** Per-connection option from #999: keep (or not) the number's history archive. */
export async function GET(_req: NextRequest, { params }: Context): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireRole("admin", { requestId, resource: "channel_sessions", allowPlatformAdmin: "leitura" });
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return fail("validation_failed", "Invalid channel.", 422, { requestId });
  const value = await readChannelArchive(createAdminClient(), auth.org.orgId, id);
  if (value === null) return fail("not_found", "Channel not found.", 404, { requestId });
  return ok({ guardar_historico: value }, { requestId });
}

export async function PATCH(req: NextRequest, { params }: Context): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  const auth = await requireRole("admin", { requestId, resource: "channel_sessions", allowPlatformAdmin: true });
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return fail("validation_failed", "Invalid channel.", 422, { requestId });
  const parsed = z.object({ guardar_historico: z.boolean() }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("validation_failed", "Say whether this number's history should be kept.", 422, { requestId });
  // Save and immediately try to apply it to the existing session. If the channel does not respond, the
  // option remains saved and takes effect the next time the session starts:
  const saved = await saveChannelArchive(createAdminClient(), auth.org.orgId, id, parsed.data.guardar_historico);
  if (!saved) return fail("not_found", "Channel not found.", 404, { requestId });
  void audit({
    action: "channel.acervo_updated",
    actorUserId: auth.user.id,
    organizationId: auth.org.orgId,
    resourceType: "channel_session",
    resourceId: id,
    requestId,
    metadata: { guardar_historico: saved.guardar_historico, aplicado: saved.aplicado },
  });
  return ok(saved, { requestId });
}
