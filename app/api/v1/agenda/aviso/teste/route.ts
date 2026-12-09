/** POST /api/v1/agenda/aviso/teste — "send a test" appointment notification. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { createSupabaseAppointmentNoticeDb } from "@/lib/calendar/aviso-de-agendamento";
import { sendAppointmentNoticeTest } from "@/lib/calendar/teste-do-aviso-de-agendamento";
import { buildAppointmentNoticeTest } from "@/lib/calendar/texto-do-aviso-de-agendamento";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createChannelPacing } from "@/lib/agent-engine/pacing/ledger-supabase";
import { env } from "@/lib/env";
import { createSupabaseNoticeDb, mask } from "@/lib/escalation/aviso-ao-suporte";
import { createNoticeTransport } from "@/lib/escalation/aviso-ao-suporte.handler";
import { translate } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const TESTS_PER_HOUR = 3;
const WINDOW_SECONDS = 3600;
const RESOURCE = "config_aviso_de_agendamento";

export async function POST(_req: NextRequest): Promise<Response> {
  // FIRST step: the test consumes a message from the customer's number.
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: RESOURCE });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const orgId = authz.org.orgId;

  const bucket = await checkRateLimit(`aviso-agenda-teste:${orgId}`, TESTS_PER_HOUR, WINDOW_SECONDS);
  if (!bucket.allowed) {
    return fail(
      "rate_limited",
      t("You've already sent three tests this hour. Wait a bit before the next one."),
      429,
      {
        requestId,
        headers: {
          "Retry-After": String(WINDOW_SECONDS),
          "X-RateLimit-Limit": String(bucket.limit),
          "X-RateLimit-Remaining": String(Math.max(0, bucket.limit - bucket.count)),
        },
      },
    );
  }

  // Use the SAVED, active configuration — resolve "use the case-notification
  // number" the same way as the real send. ⚠️ Service role:
  const admin = createAdminClient();
  const noticeDb = createSupabaseNoticeDb(admin);
  let cfg: Awaited<ReturnType<ReturnType<typeof createSupabaseAppointmentNoticeDb>["carregaConfig"]>>;
  try {
    cfg = await createSupabaseAppointmentNoticeDb(admin, noticeDb).carregaConfig(orgId);
  } catch {
    return fail("internal_error", t("We couldn't read the alert settings."), 500, { requestId });
  }
  if (!cfg?.channel_session_id || !cfg.telefone_destino) {
    return fail(
      "aviso_nao_configurado",
      t("Choose the connection and the number and save before sending the test."),
      422,
      { requestId },
    );
  }

  const result = await sendAppointmentNoticeTest(
    {
      db: noticeDb,
      transporte: await createNoticeTransport(admin),
      pacing: await createChannelPacing(admin),
      clock: () => new Date(),
      urlPublica: env.NEXT_PUBLIC_APP_URL,
    },
    {
      organizationId: orgId,
      channelSessionId: cfg.channel_session_id,
      telefone: cfg.telefone_destino,
      grupo: cfg.grupo_destino,
      corpo: (branding) => buildAppointmentNoticeTest({ marca: branding.nome, idioma: branding.idioma }),
    },
  );

  // Audit both outcomes without the message text and with the number MASKED.
  void audit({
    action: "agenda.aviso_whatsapp_teste",
    organizationId: orgId,
    actorUserId: authz.user.id,
    resourceType: RESOURCE,
    resourceId: orgId,
    metadata: {
      destino_mascarado: mask(cfg.telefone_destino),
      canal: cfg.channel_session_id,
      enviado: result.enviado,
      ...(result.enviado ? {} : { motivo: result.codigo }),
      ...(result.grupo
        ? {
            grupo_enviado: result.grupo.enviado,
            ...(result.grupo.enviado ? {} : { motivo_do_grupo: result.grupo.codigo }),
          }
        : {}),
    },
  });

  return ok(result, { requestId });
}
