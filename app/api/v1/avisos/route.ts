import { type NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { ifNoticesDisabled } from "@/lib/avisos/modulo";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { enviarPushDaOrg } from "@/lib/notifications/web_push";
import { truncar } from "@/lib/notifications/push_payload";
import { translate } from "@/lib/i18n/dicionario";

/**
 * An announcement is published when it is created — no cron/worker publishes it
 * later.
 */
const CLOCK_SKEW_TOLERANCE_MS = 60_000;

const schema = z
  .object({
    // Size limits: the announcement appears on every company's device lock screen,
    // and without a limit a multi-megabyte body could be stored and pushed.
    titulo: z.string().trim().min(1).max(120),
    corpo: z.string().max(2_000),
    publicar_em: z.string().datetime({ offset: true }).optional().nullable(),
    expira_em: z.string().datetime({ offset: true }).optional().nullable(),
  })
  .strict();

function normalizeDate(value: string | null | undefined): string | null {
  if (!value) return null;
  return new Date(value).toISOString();
}

export async function POST(req: NextRequest) {
  const requestId = randomUUID();

  // Module disabled (the default): the route does not exist, before any guard.
  const disabledResponse = await ifNoticesDisabled(requestId);
  if (disabledResponse) return disabledResponse;

  // EFFECT guard for administrative support: in `support_readonly`, the
  // announcement would be pushed to the entire company on the customer's behalf.
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const auth = await requireRole("admin", { requestId });
  if (!auth.ok) return auth.response;

  const t = (text: string) => translate(text, auth.user.idioma);

  const parsedBody = schema.safeParse(await req.json().catch(() => null));
  if (!parsedBody.success) {
    return fail("validation_error", t("Invalid announcement."), 400, {
      requestId,
      details: parsedBody.error.flatten(),
    });
  }

  const title = parsedBody.data.titulo;
  const text = parsedBody.data.corpo;
  if (!text.trim()) {
    return fail("validation_error", t("Title and body are required."), 400, { requestId });
  }

  // ONE clock for the decision, tolerance adjustment, and the
  // `shouldPublish` check below — three different `new Date()` calls would leave the window …
  const now = new Date();
  const expiresAt = normalizeDate(parsedBody.data.expira_em ?? null);
  let publishAt = normalizeDate(parsedBody.data.publicar_em ?? null);

  if (publishAt) {
    const requestedAt = new Date(publishAt).getTime();
    if (requestedAt > now.getTime() + CLOCK_SKEW_TOLERANCE_MS) {
      // Reject BEFORE insert: no process publishes a scheduled announcement,
      // so storing it would create a notice that never arrives. The response explains what to do.
      return fail(
        "aviso_agendado_nao_suportado",
        t("Scheduling an announcement is not available yet. Publish it now or send it without a publication date."),
        400,
        { requestId },
      );
    }
    if (requestedAt > now.getTime()) {
      // Within tolerance: treat it as "now" when the client's clock is ahead.
      publishAt = now.toISOString();
    }
  }

  const admin = createAdminClient();
  const { data: announcement, error } = await admin
    .from("avisos")
    .insert({
      organization_id: auth.org.orgId,
      autor_id: auth.user.id,
      titulo: title,
      corpo: text,
      // Without a date, store this route's clock. Explicit `null` does NOT trigger the
      // column's `default now()` (which is `not null`):
      publicar_em: publishAt ?? now.toISOString(),
      expira_em: expiresAt,
    })
    .select("id, organization_id, autor_id, titulo, corpo, publicar_em, expira_em, created_at")
    .single();

  if (error || !announcement) {
    return fail("internal_error", "Couldn't create the announcement.", 500, {
      requestId,
      details: error?.message,
    });
  }

  const start = publishAt ? new Date(publishAt) : now;
  const end = expiresAt ? new Date(expiresAt) : null;
  void audit({
    action: "aviso.created",
    actorUserId: auth.user.id,
    organizationId: auth.org.orgId,
    resourceType: "avisos",
    resourceId: announcement.id,
    requestId,
    bypassedRls: true,
    // Only the time window: announcement text is excluded from the append-only audit trail.
    metadata: { publicar_em: announcement.publicar_em, expira_em: announcement.expira_em },
  });

  const shouldPublish = start <= now && (!end || end > now);

  if (shouldPublish) {
    await enviarPushDaOrg(auth.org.orgId, {
      title: title,
      body: truncar(text),
      tag: `aviso:${announcement.id}`,
      href: "/app/inbox",
    });
  }

  return ok(announcement, { status: 201, requestId });
}
