/** DELETE /api/v1/voice/sessions — disconnects this organization's voice calling. */
import { randomUUID } from "node:crypto";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { translate } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import { unpairVoice } from "@/lib/voice/desparear";
import { getWacallsClient, wacallsFriendlyError } from "@/lib/wacalls/client";

export const dynamic = "force-dynamic";

export async function DELETE(): Promise<Response> {
  const requestId = randomUUID();

  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const authz = await requireRole("admin", {
    requestId,
    resource: "channel_sessions",
    allowPlatformAdmin: true,
  });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { user, org } = authz;

  const wacalls = getWacallsClient();
  if (!wacalls) {
    // 503, and not "archive it anyway": without the service there is no way to drop the
    // link, and marking the row as disconnected here would tell the UI that the …
    return fail(
      "voice_unavailable_on_installation",
      t(
        "Voice calling isn't available on this server — without it, the device can't be disconnected.",
      ),
      503,
      { requestId },
    );
  }

  const supabase = await createClient();
  try {
    const result = await unpairVoice(supabase, wacalls, org.orgId);

    if (result.desapareado) {
      void audit({
        action: "voice.session_unpaired",
        actorUserId: user.id,
        organizationId: org.orgId,
        resourceType: "channel_session",
        resourceId: result.channelSessionId,
        requestId,
        metadata: { origem: "rota" },
      });
    }

    return ok(result, { requestId });
  } catch (err) {
    logger.error("wacalls: desparear falhou", {
      request_id: requestId,
      organization_id: org.orgId,
      error: err instanceof Error ? err.message : String(err),
    });
    return fail("wacalls_error", wacallsFriendlyError(err), 502, { requestId });
  }
}
