import { randomUUID } from "node:crypto";
import { z } from "zod";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { requireRole } from "@/lib/auth/require-role";
import { isMfaOutstanding } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import {
  PairingCodeError,
  pairingPhoneSchema,
  requestChannelPairingCode,
} from "@/lib/channels/pairing-code";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";
const input = z.object({ phone_number: pairingPhoneSchema }).strict();

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const headers = { "Cache-Control": "no-store, max-age=0" };
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const authz = await requireRole("admin", {
    requestId,
    resource: "channel_sessions",
    allowPlatformAdmin: true,
  });
  if (!authz.ok) return authz.response;
  if (await isMfaOutstanding())
    return fail("mfa_required", "Confirm two-step verification.", 403, {
      requestId,
      headers,
    });
  const t = (text: string) => translate(text, authz.user.idioma);
  const path = z.object({ id: z.string().uuid() }).safeParse(await params);
  const body = input.safeParse(await req.json().catch(() => null));
  if (!path.success || !body.success)
    return fail(
      "validation_error",
      t("Enter the full phone number with country code and area code."),
      400,
      { requestId, headers },
    );
  try {
    const result = await requestChannelPairingCode(
      await createClient(),
      authz.org.orgId,
      path.data.id,
      body.data.phone_number,
    );
    void audit({
      action: "channel.pairing_code_requested",
      actorUserId: authz.user.id,
      organizationId: authz.org.orgId,
      resourceType: "channel_session",
      resourceId: path.data.id,
      requestId,
    });
    return ok(result, { requestId, headers });
  } catch (error) {
    if (error instanceof PairingCodeError)
      return fail(error.code, t(error.message), error.status, {
        requestId,
        headers: { ...headers, ...(error.status === 429 ? { "Retry-After": "30" } : {}) },
      });
    return fail(
      "pairing_unavailable",
      t("Couldn't generate the code. Try again."),
      502,
      { requestId, headers },
    );
  }
}
