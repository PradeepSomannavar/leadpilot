/**
 * PATCH /api/v1/admin/tenants/[id]/members/[userId]/email — the platform
 * admin corrects a tenant member's LOGIN email address.
 */
import { type NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { audit, hashEmail } from "@/lib/audit";
import {
  platformAdminWriteFailure,
  requirePlatformAdminWrite,
  type PlatformAdminContext,
} from "@/lib/auth/requirePlatformAdmin";
import { invalidateUser } from "@/lib/auth/short-lived-cache";
import { outputBranding } from "@/lib/branding/exit";
import { sendEmail } from "@/lib/email/router";
import { buildEmailChangeNotice } from "@/lib/email/templates/notice-of-email-switch";
import { normalizeLanguage } from "@/lib/i18n/idiomas";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { DEFAULT_TIME_ZONE, validTimeZone } from "@/lib/time/time-zones";

const bodySchema = z.object({
  email: z.string().trim().toLowerCase().email("Invalid email").max(254),
});

type OldAddressNotice = "enviado" | "sem_envio_configurado" | "sem_endereco_anterior" | "falhou";

/** Name shown in the alerts center. Never an email address, even if entered as the name. */
function noticeDisplayName(metadata: Record<string, unknown> | undefined): string {
  const displayName = typeof metadata?.full_name === "string" ? metadata.full_name.trim() : "";
  return displayName && !displayName.includes("@") ? displayName : "a team member";
}

function dateInTimezone(idioma: string, localeTimezone: string | null | undefined): string {
  const timeZone = localeTimezone && validTimeZone(localeTimezone) ? localeTimezone : DEFAULT_TIME_ZONE;
  return new Intl.DateTimeFormat(idioma, { dateStyle: "short", timeZone }).format(new Date());
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; userId: string }> },
) {
  const requestId = randomUUID();
  const { id, userId } = await params;
  if (!z.string().uuid().safeParse(id).success || !z.string().uuid().safeParse(userId).success) {
    return fail("not_found", "Member not found", 404, { requestId });
  }

  const supportDenied = await requireSupportWrite(id);
  if (supportDenied) return supportDenied;

  let adminCtx: PlatformAdminContext;
  try {
    adminCtx = await requirePlatformAdminWrite();
  } catch (err) {
    return platformAdminWriteFailure(err, requestId);
  }

  let email: string;
  try {
    email = bodySchema.parse(await req.json()).email;
  } catch {
    return fail("validation_failed", "Enter a valid email.", 400, { requestId });
  }

  const admin = createAdminClient();

  // All ACTIVE memberships for the login (the email applies to all of them).
  // The member must have active access to THIS tenant:
  const [membershipsResult, adminResult] = await Promise.all([
    admin
      .from("user_organizations")
      .select("organization_id")
      .eq("user_id", userId)
      .is("revoked_at", null),
    admin
      .from("platform_admins")
      .select("user_id")
      .eq("user_id", userId)
      .is("revoked_at", null)
      .maybeSingle(),
  ]);
  // Fail CLOSED: the account takeover guard cannot decide without knowing
  // whether the target is a platform admin; an error `null` would read as "no".
  const readError = membershipsResult.error ?? adminResult.error;
  if (readError) {
    logger.error("[admin.members.email] leitura das guardas falhou; e-mail NÃO trocado", {
      requestId,
      organization_id: id,
      erro: readError.message,
    });
    return fail("internal_error", "Couldn't change the email right now.", 500, { requestId });
  }
  const orgIds: string[] = (membershipsResult.data ?? []).map((v: { organization_id: string }) => v.organization_id);
  const ehAdmin = adminResult.data;
  if (!orgIds.includes(id)) {
    return fail("not_found", "Member has no active access in this tenant.", 404, { requestId });
  }
  if (ehAdmin) {
    return fail(
      "forbidden",
      "A platform administrator's email can't be changed here: only the account owner can change it.",
      403,
      { requestId },
    );
  }

  const { data: current, error: leituraErr } = await admin.auth.admin.getUserById(userId);
  if (leituraErr || !current?.user) {
    return fail("not_found", "Login not found.", 404, { requestId });
  }
  const previous = (current.user.email ?? "").toLowerCase();
  if (previous === email) {
    return fail("state_conflict", "This is already this person's email.", 409, { requestId });
  }

  // Use each notified company's timezone to date its alert.
  const { data: timezones, error: timezonesError } = await admin
    .from("organizations")
    .select("id, timezone")
    .in("id", orgIds);
  if (timezonesError) {
    logger.error("[admin.members.email] leitura dos fusos falhou; e-mail NÃO trocado", {
      requestId,
      organization_id: id,
      erro: timezonesError.message,
    });
    return fail("internal_error", "Couldn't change the email right now.", 500, { requestId });
  }
  const timezoneByOrg = new Map<string, string | null>(
    (timezones ?? []).map((o: { id: string; timezone: string | null }) => [o.id, o.timezone]),
  );
  const memberships = orgIds.map((orgId) => ({ orgId, fuso: timezoneByOrg.get(orgId) ?? null }));

  // (a) Notify the alerts center BEFORE GoTrue so the change cannot go unnoticed by the company.
  const orgTimezone = timezoneByOrg.get(id) ?? null;
  const displayName = noticeDisplayName(current.user.user_metadata);
  const { data: items, error: centralErr } = await admin
    .from("agent_inbox_items")
    .insert(
      memberships.map((v) => ({
        organization_id: v.orgId,
        kind: "email_de_login_trocado",
        severity: "warn",
        title: "Login email changed by the platform administrator",
        body: `The login email for ${displayName} was changed by the platform administrator on ${dateInTimezone("pt-BR", v.fuso)}.`,
      })),
    )
    .select("id");
  if (centralErr || !items || items.length !== memberships.length) {
    logger.error("[admin.members.email] aviso na Central falhou; e-mail NÃO trocado", {
      requestId,
      organization_id: id,
      erro: centralErr?.message,
    });
    return fail("internal_error", "Couldn't change the email right now.", 500, { requestId });
  }
  const alerts = (items as Array<{ id: string }>).map((i) => i.id);

  const { error } = await admin.auth.admin.updateUserById(userId, {
    email,
    email_confirm: true,
  });
  // #3696: the user's `getUser` result is cached briefly; otherwise the old email persists for up to 30 seconds.
  invalidateUser(userId);
  if (error) {
    // Rollback: the alerts said the change happened, but it did not.
    const { error: rollbackError } = await admin
      .from("agent_inbox_items")
      .delete()
      .in("id", alerts);
    if (rollbackError) {
      logger.warn("[admin.members.email] avisos na Central ficaram sem troca", {
        requestId,
        organization_id: id,
        erro: rollbackError.message,
      });
    }
    // GoTrue returns `email_exists` (422) when another login already uses the address.
    const code = (error as { code?: string }).code;
    if (
      code === "email_exists" ||
      /already (been )?registered|already exists/i.test(error.message)
    ) {
      return fail(
        "state_conflict",
        "This email is already used by another login on this installation.",
        409,
        {
          requestId,
        },
      );
    }
    if (code === "validation_failed" || code === "email_address_invalid") {
      return fail("validation_failed", "The authentication provider refused this email.", 400, {
        requestId,
      });
    }
    return fail("internal_error", "Couldn't change the email right now.", 500, { requestId });
  }

  // (b) Notify the old address after the change. Fail open: a failed notice
  // cannot undo the completed change.
  let oldAddressNotice: OldAddressNotice = "sem_endereco_anterior";
  if (previous) {
    try {
      const idioma = normalizeLanguage(
        typeof current.user.user_metadata?.locale === "string" ? current.user.user_metadata.locale : null,
      );
      const branding = await outputBranding(id, { semMemo: true });
      const requestBody = buildEmailChangeNotice({ marca: branding, idioma, data: dateInTimezone(idioma, orgTimezone) });
      const delivery = await sendEmail({ to: previous, fromName: branding.nome, ...requestBody });
      oldAddressNotice = delivery.ok ? "enviado" : delivery.error === "not_configured" ? "sem_envio_configurado" : "falhou";
      if (!delivery.ok) {
        logger.warn("[admin.members.email] aviso ao endereço antigo não saiu", {
          requestId,
          organization_id: id,
          erro: delivery.error,
        });
      }
    } catch (err) {
      oldAddressNotice = "falhou";
      logger.warn("[admin.members.email] aviso ao endereço antigo lançou", {
        requestId,
        organization_id: id,
        erro: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Hashes only: the audit log does not store plaintext email addresses (personal data).
  void audit({
    action: "member.email_changed",
    actorUserId: adminCtx.user.id,
    actingAsPlatformAdmin: true,
    bypassedRls: true,
    organizationId: id,
    resourceType: "user",
    resourceId: userId,
    requestId,
    metadata: {
      email_hash_anterior: previous ? hashEmail(previous) : null,
      email_hash_novo: hashEmail(email),
      avisos_na_central: alerts,
      aviso_ao_endereco_antigo: oldAddressNotice,
    },
  });

  return ok({ user_id: userId, email }, { requestId });
}
