/** POST /api/v1/agenda/aviso/teste — "send a test" appointment notification. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { createSupabaseAvisoDeAgendamentoDb } from "@/lib/agenda/aviso-de-agendamento";
import { enviarTesteDoAvisoDeAgendamento } from "@/lib/agenda/teste-do-aviso-de-agendamento";
import { montarTesteDoAvisoDeAgendamento } from "@/lib/agenda/texto-do-aviso-de-agendamento";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { criarPacingDoCanal } from "@/lib/agent-engine/pacing/ledger-supabase";
import { env } from "@/lib/env";
import { createSupabaseAvisoDb, mascara } from "@/lib/escalacao/aviso-ao-suporte";
import { criarTransporteDoAviso } from "@/lib/escalacao/aviso-ao-suporte.handler";
import { traduzir } from "@/lib/i18n/dicionario";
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
  const t = (text: string) => traduzir(text, authz.user.idioma);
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
  const noticeDb = createSupabaseAvisoDb(admin);
  let cfg: Awaited<ReturnType<ReturnType<typeof createSupabaseAvisoDeAgendamentoDb>["carregaConfig"]>>;
  try {
    cfg = await createSupabaseAvisoDeAgendamentoDb(admin, noticeDb).carregaConfig(orgId);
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

  const result = await enviarTesteDoAvisoDeAgendamento(
    {
      db: noticeDb,
      transporte: await criarTransporteDoAviso(admin),
      pacing: await criarPacingDoCanal(admin),
      clock: () => new Date(),
      urlPublica: env.NEXT_PUBLIC_APP_URL,
    },
    {
      organizationId: orgId,
      channelSessionId: cfg.channel_session_id,
      telefone: cfg.telefone_destino,
      grupo: cfg.grupo_destino,
      corpo: (branding) => montarTesteDoAvisoDeAgendamento({ marca: branding.nome, idioma: branding.idioma }),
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
      destino_mascarado: mascara(cfg.telefone_destino),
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
