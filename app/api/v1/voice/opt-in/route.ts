/** GET/PUT /api/v1/voice/opt-in — is this organization's voice calling on? */
import type { NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { roleAtLeast } from "@/lib/auth/types";
import { env } from "@/lib/env";
import { translate } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import { unpairVoice } from "@/lib/voice/desparear";
import { readOrganizationSelection } from "@/lib/voice/guard";
import { voiceState, doesInstallationOfferVoice } from "@/lib/voice/opt-in";
import { getWacallsClient, wacallsFriendlyError } from "@/lib/wacalls/client";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const requestId = randomUUID();

  const authz = await requireRole("manager", { requestId, resource: "org_voice_calls" });
  if (!authz.ok) return authz.response;
  const { org } = authz;

  const db = await createClient();

  // Fails CLOSED on the state information: saying "on" because the read
  // blew up would make the UI offer pairing a number whose consent nobody …
  let escolha, riskAcceptedAt;
  try {
    ({ escolha, riscoAceitoEm: riskAcceptedAt } = await readOrganizationSelection(db, org.orgId));
  } catch (err) {
    return fail("read_failed", err instanceof Error ? err.message : String(err), 500, {
      requestId,
    });
  }

  const state = voiceState(escolha, doesInstallationOfferVoice(env.WACALLS_API_BASE_URL));

  return ok(
    { ...state, riscoAceitoEm: riskAcceptedAt, podeEditar: roleAtLeast(org.role, "admin") },
    { requestId },
  );
}

const putBodySchema = z.object({
  enabled: z.boolean(),
  /** Turning it on requires accepting the risk EXPLICITLY, in the same body. */
  riscoAceito: z.boolean().optional(),
});

export async function PUT(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const authz = await requireRole("admin", { requestId, resource: "org_voice_calls" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { user, org } = authz;

  const parsed = putBodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("invalid_body", t("invalid body"), 422, {
      requestId,
      details: parsed.error.issues,
    });
  }
  const body = parsed.data;

  if (body.enabled && !body.riscoAceito) {
    return fail(
      "voice_risk_not_accepted",
      t(
        "To turn on voice calling, you need to accept the risk of linking a second device to your number.",
      ),
      422,
      { requestId },
    );
  }

  // Turning it on in an environment without the service saves a choice that becomes no
  // capability at all, and the UI would show "on" with the pair button returning 503. …
  if (body.enabled && !doesInstallationOfferVoice(env.WACALLS_API_BASE_URL)) {
    return fail(
      "voice_unavailable_on_installation",
      t(
        "Voice calling isn't available on this server. Whoever administers the installation needs to enable it first.",
      ),
      503,
      { requestId },
    );
  }

  const db = await createClient();

  // ═══ TURNING IT OFF REALLY DISCONNECTS ═══
  let deviceDisconnected = false;
  if (!body.enabled) {
    const wacalls = getWacallsClient();
    if (wacalls) {
      try {
        const result = await unpairVoice(db, wacalls, org.orgId);
        deviceDisconnected = result.desapareado;
        if (result.desapareado) {
          void audit({
            action: "voice.session_unpaired",
            actorUserId: user.id,
            organizationId: org.orgId,
            resourceType: "channel_session",
            resourceId: result.channelSessionId,
            requestId,
            metadata: { origem: "desligou_a_feature" },
          });
        }
      } catch (err) {
        logger.error("wacalls: desligar a feature não conseguiu desparear", {
          request_id: requestId,
          organization_id: org.orgId,
          error: err instanceof Error ? err.message : String(err),
        });
        return fail("wacalls_error", wacallsFriendlyError(err), 502, { requestId });
      }
    }
    // `wacalls === null` (installation without the service) does NOT block turning it off:
    // there is nobody to ask for the logout, and stopping the organization from recording that it
    // no longer wants the feature would trap it in the decision because of someone
    // else's configuration.
  }

  const nowIso = new Date().toISOString();
  const { data: saved, error } = await db
    .from("org_voice_calls")
    .upsert(
      {
        organization_id: org.orgId,
        enabled: body.enabled,
        // Turning it off does not erase whoever accepted: the trace that someone authorized
        // it one day is what answers "who it was" after a block.
        ...(body.enabled ? { risk_accepted_at: nowIso, risk_accepted_by: user.id } : {}),
        updated_at: nowIso,
      },
      { onConflict: "organization_id" },
    )
    .select("enabled, risk_accepted_at")
    .maybeSingle();

  if (error) return fail("save_failed", error.message, 500, { requestId });
  if (!saved) {
    // An upsert matching zero rows returns SUCCESS in PostgREST — the UI would say
    // "saved" without anything being saved. Same care as the guardrails route.
    return fail(
      "save_failed",
      t("nothing was saved — check the organization's permissions"),
      500,
      { requestId },
    );
  }

  void audit({
    action: "voice.opt_in_changed",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "org_voice_calls",
    // The key is the organization itself — there is no resource uuid to reference.
    resourceId: null,
    requestId,
    metadata: { enabled: body.enabled },
  });

  // `aparelhoDesconectado` travels along because the UI must not invent it.
  return ok({ ...saved, aparelhoDesconectado: deviceDisconnected }, { requestId });
}
