import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET  — public VAPID key (or enabled=false if the operator has not configured it)
 * and the company's lock-screen option, applied by the open app's tray. …
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { lerTelaBloqueada } from "@/lib/notifications/tela-bloqueada";
import { vapidPronto, vapidPublica } from "@/lib/notifications/vapid";
import { ehServicoDePushConhecido } from "@/lib/notifications/servicos-de-push";
import { translate } from "@/lib/i18n/dicionario";
import { NOTIFY_UI_CATEGORIES } from "@/lib/notifications/prefs";

export const dynamic = "force-dynamic";

const subSchema = z.object({
  endpoint: z.string().url().refine(ehServicoDePushConhecido, "Push service not recognized."),
  keys: z.object({
    p256dh: z.string().min(1),
    auth: z.string().min(1),
  }),
  // Absent means a browser predating this version: store an empty list, meaning "receive all".
  tipos_calados: z.array(z.enum(NOTIFY_UI_CATEGORIES)).max(NOTIFY_UI_CATEGORIES.length).optional(),
});

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "push_subscriptions" });
  if (!authz.ok) return authz.response;
  const { modo: mode } = await lerTelaBloqueada(createAdminClient(), authz.org.orgId);
  return ok({ enabled: vapidPronto(), public_key: vapidPublica(), conteudo: mode }, { requestId });
}

export async function PUT(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "push_subscriptions" });
  if (!authz.ok) return authz.response;
  const t = (message: string) => translate(message, authz.user.idioma);
  if (!vapidPronto()) {
    return fail("unavailable", t("Web Push isn't configured in this installation."), 503, { requestId });
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return fail("invalid_request", t("Invalid JSON body."), 400, { requestId });
  }
  const parsed = subSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid fields."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }

  const { user, org } = authz;
  const supabase = await createClient();
  const { error } = await supabase.from("push_subscriptions" as never).upsert(
    {
      organization_id: org.orgId,
      user_id: user.id,
      endpoint: parsed.data.endpoint,
      p256dh: parsed.data.keys.p256dh,
      auth: parsed.data.keys.auth,
      tipos_calados: [...new Set(parsed.data.tipos_calados ?? [])],
      updated_at: new Date().toISOString(),
    } as never,
    { onConflict: "endpoint" },
  );

  if (error) {
    if (error.code === "PGRST205") {
      return fail("unavailable", t("Web Push isn't in this installation's database yet."), 503, { requestId });
    }
    return fail("internal_error", error.message, 500, { requestId });
  }

  void audit({
    action: "notification_prefs.changed",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "push_subscription",
    requestId,
    metadata: { channel: "web_push", tipos_calados: [...new Set(parsed.data.tipos_calados ?? [])] },
  });

  return ok({ ok: true }, { requestId });
}

export async function DELETE(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "push_subscriptions" });
  if (!authz.ok) return authz.response;
  const t = (message: string) => translate(message, authz.user.idioma);

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return fail("invalid_request", t("Invalid JSON body."), 400, { requestId });
  }
  const parsed = z.object({ endpoint: z.string().url() }).safeParse(raw);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid fields."), 422, { requestId });
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("push_subscriptions" as never)
    .delete()
    .eq("endpoint" as never, parsed.data.endpoint)
    .eq("user_id" as never, authz.user.id)
    .select("organization_id");

  if (error) return fail("internal_error", error.message, 500, { requestId });
  // If no row was removed, there was no mutation and nothing to audit.
  const wasRemoved = (data as Array<{ organization_id: string }> | null)?.[0];
  if (wasRemoved) {
    void audit({
      action: "notification_prefs.push_subscription_removed",
      actorUserId: authz.user.id,
      organizationId: wasRemoved.organization_id,
      resourceType: "push_subscription",
      requestId,
      metadata: { channel: "web_push", escopo: "aparelho" },
    });
  }
  return ok({ ok: true }, { requestId });
}
