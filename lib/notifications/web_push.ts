import * as webpush from "web-push";

import { roleAtLeast, type Role } from "@/lib/auth/types";
import { createAdminClient } from "@/lib/supabase/admin";
import { logger } from "@/lib/logger";
import { env } from "@/lib/env";
import { isVapidReady, publicVapidKey, vapidSubject } from "./vapid";
import { isKnownPushService } from "./push-services";
import type { PushPayload } from "./push_payload";
import { readLockScreen, redactForLockScreen } from "./lock-screen";

type Admin = ReturnType<typeof createAdminClient>;

export type PushSubRow = {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
};

type Enrollment = PushSubRow & { user_id: string };

const NOTHING = { sent: 0, gone: 0 } as const;

async function activeMembers(
  admin: Admin,
  organizationId: string,
  roleMinimum?: Role,
): Promise<Set<string> | null> {
  const { data, error } = await admin
    .from("user_organizations")
    .select("user_id, role")
    .eq("organization_id", organizationId)
    .is("revoked_at", null);
  if (error) {
    logger.warn("push_membros_ativos_falhou", { detail: error.message });
    return null;
  }
  const members = (data ?? []) as Array<{ user_id: string; role: string | null }>;
  return new Set(
    members.filter((m) => !roleMinimum || roleAtLeast(m.role, roleMinimum)).map((m) => m.user_id),
  );
}

async function enrollmentsThatSilenced(
  admin: Admin,
  organizationId: string,
  type: NonNullable<PushPayload["tipo"]>,
): Promise<Set<string>> {
  const { data, error } = await admin
    .from("push_subscriptions")
    .select("id")
    .eq("organization_id", organizationId)
    .contains("tipos_calados", [type]);
  if (error) {
    logger.warn("push_tipos_calados_falhou", { detail: error.message });
    return new Set();
  }
  return new Set(((data ?? []) as Array<{ id: string }>).map((l) => l.id));
}

async function sendAtEnrollments(
  admin: Admin,
  organizationId: string,
  enrollments: Enrollment[],
  payload: PushPayload,
  roleMinimum?: Role,
): Promise<{ sent: number; gone: number }> {
  const known = enrollments.filter((i) => isKnownPushService(i.endpoint));
  if (known.length === 0) return NOTHING;
  const members = await activeMembers(admin, organizationId, roleMinimum);
  if (!members) return NOTHING;
  const silenced = payload.tipo ? await enrollmentsThatSilenced(admin, organizationId, payload.tipo) : null;
  const rows = known.filter((i) => members.has(i.user_id) && !silenced?.has(i.id));
  if (rows.length === 0) return NOTHING;

  const { modo: mode, idioma: language } = await readLockScreen(admin, organizationId);
  const body = JSON.stringify(redactForLockScreen(payload, mode, language));

  webpush.setVapidDetails(await vapidSubject(), publicVapidKey()!, env.VAPID_PRIVATE_KEY.trim());

  let sent = 0;
  let gone = 0;

  await Promise.all(
    rows.map(async (row) => {
      try {
        await webpush.sendNotification(
          { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
          body,
        );
        sent += 1;
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) {
          gone += 1;
          await admin
            .from("push_subscriptions")
            .delete()
            .eq("id", row.id)
            .eq("organization_id", organizationId);
          return;
        }
        logger.warn("web_push_send_failed", { status: status ?? 0 });
      }
    }),
  );

  return { sent, gone };
}

export type PushDestination = {
  soUsuario?: string;
  soUsuarios?: ReadonlyArray<string>;
  papelMinimo?: Role;
  excetoUsuario?: string;
};

export async function sendOrgPush(
  organizationId: string,
  payload: PushPayload,
  who: PushDestination = {},
  admin: Admin = createAdminClient(),
): Promise<{ sent: number; gone: number }> {
  if (!isVapidReady()) return NOTHING;

  let query = admin
    .from("push_subscriptions")
    .select("id, user_id, endpoint, p256dh, auth")
    .eq("organization_id", organizationId);
  if (who.soUsuario) query = query.eq("user_id", who.soUsuario);
  if (who.soUsuarios) query = query.in("user_id", [...who.soUsuarios]);
  const { data, error } = await query;
  if (error) {
    logger.warn("push_subscriptions_list_failed", { detail: error.message });
    return NOTHING;
  }
  const rowsLocal = who.excetoUsuario
    ? ((data ?? []) as Enrollment[]).filter((l) => l.user_id !== who.excetoUsuario)
    : ((data ?? []) as Enrollment[]);
  return sendAtEnrollments(admin, organizationId, rowsLocal, payload, who.papelMinimo);
}

export async function sendPushToUser(
  organizationId: string,
  userId: string,
  payload: PushPayload,
): Promise<{ sent: number; gone: number }> {
  return sendOrgPush(organizationId, payload, { soUsuario: userId });
}

export async function sendPushToConversationViewers(
  organizationId: string,
  conversationId: string,
  payload: PushPayload,
  onlyUsers?: ReadonlyArray<string>,
  admin: Admin = createAdminClient(),
): Promise<{ sent: number; gone: number }> {
  if (!isVapidReady() || onlyUsers?.length === 0) return NOTHING;
  const { data, error } = await admin.rpc("fn_push_subscriptions_that_can_view_conversation", {
    p_org: organizationId,
    p_conversation: conversationId,
  });
  if (error) {
    logger.warn("push_subscriptions_visible_list_failed", { detail: error.message });
    return NOTHING;
  }
  const visible: Enrollment[] = data ?? [];
  const rowsLocal = visible.filter((l) => !onlyUsers || onlyUsers.includes(l.user_id));
  return sendAtEnrollments(admin, organizationId, rowsLocal, payload);
}

type broadEnrollment = Enrollment & { ampla: boolean };

export type StageTexts = {
  ampla: PushPayload;
  daCarteira: PushPayload;
  semValor: PushPayload;
};

export async function sendStagePushToDealViewers(
  organizationId: string,
  leadId: string,
  texts: StageTexts,
  roleMinimum: Role,
  admin: Admin = createAdminClient(),
): Promise<{ sent: number; gone: number }> {
  if (!isVapidReady()) return NOTHING;
  const { data, error } = await admin.rpc("fn_push_subscriptions_that_can_view_deal", {
    p_org: organizationId,
    p_lead: leadId,
  });
  if (error) {
    logger.warn("push_inscricoes_que_veem_o_negocio_falhou", { detail: error.message });
    return sendOrgPush(organizationId, texts.semValor, { papelMinimo: roleMinimum }, admin);
  }
  const see = (data ?? []) as broadEnrollment[];
  const ofManagement = await sendAtEnrollments(
    admin,
    organizationId,
    see.filter((l) => l.ampla),
    texts.ampla,
    roleMinimum,
  );
  const ofPortfolio = await sendAtEnrollments(
    admin,
    organizationId,
    see.filter((l) => !l.ampla),
    texts.daCarteira,
    roleMinimum,
  );

  const { data: all, error: errorOfList } = await admin
    .from("push_subscriptions")
    .select("id, user_id, endpoint, p256dh, auth")
    .eq("organization_id", organizationId);
  if (errorOfList) {
    logger.warn("push_subscriptions_list_failed", { detail: errorOfList.message });
    return { sent: ofManagement.sent + ofPortfolio.sent, gone: ofManagement.gone + ofPortfolio.gone };
  }
  const idsThatSee = new Set(see.map((l) => l.user_id));
  const notSee = ((all ?? []) as Enrollment[]).filter((l) => !idsThatSee.has(l.user_id));
  const fixed = await sendAtEnrollments(admin, organizationId, notSee, texts.semValor, roleMinimum);

  return {
    sent: ofManagement.sent + ofPortfolio.sent + fixed.sent,
    gone: ofManagement.gone + ofPortfolio.gone + fixed.gone,
  };
}
