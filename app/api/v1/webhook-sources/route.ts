import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET  /api/v1/webhook-sources — lists automatic contact sources for the active organization.
 * POST /api/v1/webhook-sources — creates one (generates path_token on the server).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { rejectionResponse } from "@/lib/api/recusa";
import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import {
  criarEntradaAutomatica,
  listarEntradasAutomaticas,
  type DepsDaOperacao,
} from "@/lib/operacao/entradas-automaticas";
import { createWebhookSourceSchema } from "@/lib/schemas";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { encryptWebhookSecret } from "@/lib/webhooks/secrets";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "webhook_sources" });
  if (!authz.ok) return authz.response;

  const supabase = await createClient();
  try {
    const entries = await listarEntradasAutomaticas({
      supabase,
      organizationId: authz.org.orgId,
      actor: { type: "user", id: authz.user.id, role: authz.org.role },
      requestId,
    });
    return ok(entries, { requestId });
  } catch (err) {
    return rejectionResponse(err, requestId);
  }
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "webhook_sources" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);

  let raw: unknown = {};
  try {
    raw = await req.json();
  } catch {
    raw = {};
  }
  const parsed = createWebhookSourceSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("invalid_request", t("Invalid data."), 400, {
      requestId,
      details: parsed.error.flatten(),
    });
  }

  // The secret is never stored in plaintext (migration 0041): encrypt via the admin RPC
  // (grant service_role).
  let secretEncrypted: string | null = null;
  if (parsed.data.secret) {
    secretEncrypted = await encryptWebhookSecret(createAdminClient(), parsed.data.secret);
    if (secretEncrypted === null) {
      return fail(
        "encryption_unavailable",
        t("Couldn't securely save the secret: this installation's encryption key isn't active. Whoever administers the server can fix it by running update.sh, which generates and activates the key. In the meantime, you can create the source without a secret."),
        422,
        { requestId },
      );
    }
  }

  const supabase = await createClient();
  const deps: DepsDaOperacao = {
    supabase,
    organizationId: authz.org.orgId,
    actor: { type: "user", id: authz.user.id, role: authz.org.role },
    requestId,
  };

  try {
    const createdRecord = await criarEntradaAutomatica(deps, {
      name: parsed.data.name,
      default_pipeline_id: parsed.data.default_pipeline_id,
      default_stage_id: parsed.data.default_stage_id,
      redirect_to: parsed.data.redirect_to ?? null,
      field_map: parsed.data.field_map,
      form_fields: parsed.data.form_fields,
      secret_encrypted: secretEncrypted,
    });
    return ok(createdRecord, { requestId, status: 201 });
  } catch (err) {
    return rejectionResponse(err, requestId);
  }
}
