import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/lgpd/requests/[id]/art12 */
import { createHash, randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { ApiErrorCodes } from "@/lib/api/errors";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import {
  RequiredReason,
  withinOneMonthDeadline,
  buildArt12Notice,
  oneMonthDeadline,
  sendArt12Notice,
} from "@/lib/lgpd/avisos-do-artigo-12";
import { EmailNotConfigured } from "@/lib/lgpd/email-delivery";
import { deadlineDay } from "@/lib/lgpd/sla";
import { outputBranding } from "@/lib/branding/saida";
import { organizationProfile, DEFAULT_COUNTRY } from "@/lib/legal/perfil-do-pais";
import { translate } from "@/lib/i18n/dicionario";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  kind: z.enum(["refusal", "extension"]),
  reason: z.string().trim().min(10).max(500),
});

/** Only OPEN requests can be denied or extended: a closed request has nothing to extend. */
const OPEN_STATUSES = new Set(["received", "processing", "pending_review"]);

interface RequestRow {
  id: string;
  organization_id: string;
  request_type: string;
  status: string;
  contact_id: string | null;
  received_at: string;
  due_at: string;
  request_payload: Record<string, unknown> | null;
}

interface Art12Record {
  kind: "refusal" | "extension";
  reason: string;
  sent_at: string;
  prazo_de_um_mes: string;
  dentro_do_prazo: boolean;
  /** Every outcome already communicated for this request, not just the last (see guard below). */
  avisados?: ("refusal" | "extension")[];
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();

  const authz = await requireRole("admin", {
    requestId,
    resource: "lgpd_requests",
    allowPlatformAdmin: true,
    permiteOrgSuspensa: true,
  });
  if (!authz.ok) return authz.response;
  const t = (message: string) => translate(message, authz.user.idioma);
  const orgId = authz.org.orgId;
  const admin = createAdminClient();

  // The art. 12.º notice applies only to organizations OUTSIDE Brazil
  // (product decision of 2026-10-16):
  const profile = await organizationProfile(admin, orgId);
  if (profile.codigo === DEFAULT_COUNTRY) {
    return fail(
      ApiErrorCodes.lgpd_art12_so_fora_do_brasil,
      t("The Art. 12 notice is only for organizations outside Brazil."),
      422,
      { requestId },
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return fail("invalid_request", "Invalid JSON body.", 400, { requestId });
  }

  const parsed = bodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid parameters."), 422, {
      details: parsed.error.flatten(),
      requestId,
    });
  }
  const { kind, reason } = parsed.data;

  const { id } = await params;
  const { data, error } = await admin
    .from("lgpd_requests")
    .select(
      "id, organization_id, request_type, status, contact_id, received_at, due_at, request_payload",
    )
    .eq("organization_id", orgId)
    .eq("id", id)
    .maybeSingle();

  if (error) {
    return fail("internal_error", error.message, 500, { requestId });
  }
  const requestRow = data as RequestRow | null;
  if (!requestRow) {
    return fail("not_found", t("Request not found."), 404, { requestId });
  }

  if (!OPEN_STATUSES.has(requestRow.status)) {
    return fail(
      "conflict",
      t("The request is already closed — the Art. 12 notice is only sent for an open request."),
      409,
      { details: { status: requestRow.status }, requestId },
    );
  }

  const payload = (requestRow.request_payload ?? {}) as Record<string, unknown>;
  const previousNotice = (payload["art12"] ?? null) as Art12Record | null;
  if (previousNotice && previousNotice.kind === kind) {
    // If this outcome was already communicated, do not email the data subject twice.
    // (`...previousNotice` comes BEFORE `kind`:
    return ok(
      { request_id: requestRow.id, ...previousNotice, kind, duplicate: true },
      { requestId },
    );
  }
  // Communicate each outcome ONCE per request, not just when it differs from the last:
  // alternating between denial and extension neither resends email nor extends the deadline again.
  const notifiedOutcomes = new Set(previousNotice ? [...(previousNotice.avisados ?? []), previousNotice.kind] : []);
  if (notifiedOutcomes.has(kind)) {
    return ok({ request_id: requestRow.id, kind, duplicate: true }, { requestId });
  }

  // Take the data subject's address from the contact, with the request payload as fallback —
  // the platform webhook supplies the email even when the local contact does not …
  let dataSubjectEmail: string | null = null;
  if (requestRow.contact_id) {
    const { data: contact } = await admin
      .from("contacts")
      .select("email")
      .eq("organization_id", orgId)
      .eq("id", requestRow.contact_id)
      .maybeSingle();
    dataSubjectEmail = ((contact as { email?: string | null } | null)?.email ?? "").trim() || null;
  }
  const payloadEmail = payload["email"];
  if (!dataSubjectEmail && typeof payloadEmail === "string") {
    dataSubjectEmail = payloadEmail.trim() || null;
  }
  if (!dataSubjectEmail) {
    return fail("titular_sem_email", t("The data subject has no email to receive the notice."), 422, {
      requestId,
    });
  }

  const receivedAt = new Date(requestRow.received_at);
  const now = new Date();
  const deadline = oneMonthDeadline(receivedAt);
  // The country guard at the top of this route already read the profile: that
  // SINGLE read determines the notice's language and applicable law.
  const branding = await outputBranding(orgId, { semMemo: true });

  try {
    await sendArt12Notice(
      {
        desfecho: kind === "refusal" ? "recusa" : "prorrogacao",
        requestId: requestRow.id,
        marca: branding,
        perfil: profile,
        motivo: reason,
        novaData: oneMonthDeadline(now),
        prazoDeUmMes: deadline,
        recebidoEm: receivedAt,
      },
      dataSubjectEmail,
    );
  } catch (err) {
    if (err instanceof RequiredReason) {
      return fail("motivo_obrigatorio", t("Invalid parameters."), 422, { requestId });
    }
    if (err instanceof EmailNotConfigured) {
      return fail("email_not_configured", t("Email is not configured in this installation."), 503, {
        requestId,
      });
    }
    return fail("email_send_failed", t("The notice could not be sent to the data subject."), 502, {
      requestId,
    });
  }

  const art12Record: Art12Record = {
    kind,
    reason,
    sent_at: now.toISOString(),
    prazo_de_um_mes: deadline.toISOString(),
    dentro_do_prazo: withinOneMonthDeadline(receivedAt, now),
    avisados: [...notifiedOutcomes, kind],
  };

  // An extension moves the response deadline (n.º 5), but never EARLIER than
  // the row already promised — a later due date is not shortened.
  const newDueDay = deadlineDay(oneMonthDeadline(now));
  const currentDueDay = deadlineDay(requestRow.due_at);
  const extendsDeadline =
    kind === "extension" &&
    newDueDay !== null &&
    (currentDueDay === null || newDueDay > currentDueDay);
  const newDeadline = extendsDeadline ? `${newDueDay}T00:00:00.000Z` : null;

  const { error: updErr } = await admin
    .from("lgpd_requests")
    .update({
      request_payload: { ...payload, art12: art12Record },
      ...(newDeadline ? { due_at: newDeadline } : {}),
    })
    .eq("organization_id", orgId)
    .eq("id", requestRow.id);

  if (updErr) {
    return fail("internal_error", updErr.message, 500, { requestId });
  }

  void audit({
    action: "lgpd.art12_notice_sent",
    actorUserId: authz.user.id,
    organizationId: orgId,
    resourceType: "lgpd_request",
    resourceId: requestRow.id,
    requestId,
    metadata: {
      kind,
      dentro_do_prazo: art12Record.dentro_do_prazo,
      request_type: requestRow.request_type,
      // Do NOT put the raw reason in the audit: the full text stays in
      // `request_payload.art12`.
      motivo_hash: createHash("sha256").update(reason).digest("hex").slice(0, 12),
      prorrogou_prazo: newDeadline !== null,
    },
  });

  return ok(
    {
      request_id: requestRow.id,
      ...art12Record,
      kind,
      duplicate: false,
      ...(newDeadline ? { due_at: newDeadline } : {}),
    },
    { requestId },
  );
}
