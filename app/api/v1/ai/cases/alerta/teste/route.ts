/** POST /api/v1/ai/cases/alerta/teste — "send test alert". */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createChannelPacing } from "@/lib/agent-engine/pacing/ledger-supabase";
import { env } from "@/lib/env";
import { createSupabaseAvisoDb, mascara } from "@/lib/escalacao/aviso-ao-suporte";
import { criarTransporteDoAviso } from "@/lib/escalacao/aviso-ao-suporte.handler";
import { enviarAvisoDeTeste } from "@/lib/escalacao/aviso-de-teste";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Three per hour, per organization. See the file header: the number's cap is 20/day. */
const TESTS_PER_HOUR = 3;
const WINDOW_SECONDS = 3600;

export async function POST(_req: NextRequest): Promise<Response> {
  // FIRST step in the handler: the test USES a message from the customer's number,
  // and read-only impersonation must not spend anyone's resources.
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "config_aviso_de_caso" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const orgId = authz.org.orgId;

  const rateLimit = await checkRateLimit(`aviso-teste:${orgId}`, TESTS_PER_HOUR, WINDOW_SECONDS);
  if (!rateLimit.allowed) {
    return fail(
      "rate_limited",
      t("You've already sent three tests this hour. Wait a bit before the next one."),
      429,
      {
        requestId,
        headers: {
          "Retry-After": String(WINDOW_SECONDS),
          "X-RateLimit-Limit": String(rateLimit.limit),
          "X-RateLimit-Remaining": String(Math.max(0, rateLimit.limit - rateLimit.count)),
        },
      },
    );
  }

  // The SAVED configuration, read through the session client (this table's RLS is
  // `admin`).
  const db = await createClient();
  const { data, error } = await db
    .from("config_aviso_de_caso")
    .select("channel_session_id, telefone_destino, resposta_whatsapp_habilitada, modelo_id")
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) {
    return fail("internal_error", t("We couldn't read the alert settings."), 500, {
      requestId,
    });
  }
  const cfg = data as {
    channel_session_id: string | null;
    telefone_destino: string;
    resposta_whatsapp_habilitada: boolean | null;
    modelo_id?: string | null;
  } | null;
  if (!cfg?.channel_session_id) {
    return fail(
      "aviso_nao_configurado",
      t("Choose the connection and the number and save before sending the test."),
      422,
      { requestId },
    );
  }

  const admin = createAdminClient();
  const result = await enviarAvisoDeTeste(
    {
      // ⚠️ `createSupabaseAvisoDb` manually filters `organization_id` in every
      // query — this is the service-role client, and the organization comes from the session.
      db: createSupabaseAvisoDb(admin),
      transporte: await criarTransporteDoAviso(admin),
      pacing: await createChannelPacing(admin),
      clock: () => new Date(),
      urlPublica: env.NEXT_PUBLIC_APP_URL,
    },
    {
      organizationId: orgId,
      channelSessionId: cfg.channel_session_id,
      telefone: cfg.telefone_destino,
      respostaWhatsappHabilitada: cfg.resposta_whatsapp_habilitada === true,
      // The SAVED template (migration 9094): it is used for the real alert sent through
      // a template-only connection, and the test exercises that same path.
      ...(cfg.modelo_id ? { modeloId: cfg.modelo_id } : {}),
    },
  );

  // Audited for BOTH outcomes: the attempt is the event, and the rejection reason
  // later answers "why isn't the alert sent from here?"
  void audit({
    action: "ai.case_alert_test_sent",
    organizationId: orgId,
    actorUserId: authz.user.id,
    resourceType: "config_aviso_de_caso",
    resourceId: orgId,
    metadata: {
      destino_mascarado: mascara(cfg.telefone_destino),
      canal: cfg.channel_session_id,
      enviado: result.enviado,
      ...(result.enviado ? {} : { motivo: result.codigo }),
    },
  });

  return ok(result, { requestId });
}
