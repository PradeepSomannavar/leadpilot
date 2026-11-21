/** POST /api/v1/ai/cases/alerta/teste — "enviar aviso de teste". */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { criarPacingDoCanal } from "@/lib/agent-engine/pacing/ledger-supabase";
import { env } from "@/lib/env";
import { createSupabaseAvisoDb, mascara } from "@/lib/escalacao/aviso-ao-suporte";
import { criarTransporteDoAviso } from "@/lib/escalacao/aviso-ao-suporte.handler";
import { enviarAvisoDeTeste } from "@/lib/escalacao/aviso-de-teste";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Três por hora, por organização. Ver o cabeçalho: o teto do número é 20/dia. */
const TESTES_POR_HORA = 3;
const JANELA_SEGUNDOS = 3600;

export async function POST(_req: NextRequest): Promise<Response> {
  // PRIMEIRO passo do handler: o teste GASTA uma mensagem do número do cliente,
  // e acompanhamento somente-leitura não gasta nada de ninguém.
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "config_aviso_de_caso" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const orgId = authz.org.orgId;

  const balde = await checkRateLimit(`aviso-teste:${orgId}`, TESTES_POR_HORA, JANELA_SEGUNDOS);
  if (!balde.allowed) {
    return fail(
      "rate_limited",
      t("You've already sent three tests this hour. Wait a bit before the next one."),
      429,
      {
        requestId,
        headers: {
          "Retry-After": String(JANELA_SEGUNDOS),
          "X-RateLimit-Limit": String(balde.limit),
          "X-RateLimit-Remaining": String(Math.max(0, balde.limit - balde.count)),
        },
      },
    );
  }

  // A configuração SALVA, lida pelo client de sessão (a RLS desta tabela é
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
  const resultado = await enviarAvisoDeTeste(
    {
      // ⚠️ `createSupabaseAvisoDb` filtra `organization_id` À MÃO em toda
      // consulta — o client é o de service role, e a organização vem da sessão.
      db: createSupabaseAvisoDb(admin),
      transporte: await criarTransporteDoAviso(admin),
      pacing: await criarPacingDoCanal(admin),
      clock: () => new Date(),
      urlPublica: env.NEXT_PUBLIC_APP_URL,
    },
    {
      organizationId: orgId,
      channelSessionId: cfg.channel_session_id,
      telefone: cfg.telefone_destino,
      respostaWhatsappHabilitada: cfg.resposta_whatsapp_habilitada === true,
      // O modelo SALVO (migration 9094): é com ele que o aviso real sai pela
      // conexão que só manda modelo, e o teste prova esse mesmo caminho.
      ...(cfg.modelo_id ? { modeloId: cfg.modelo_id } : {}),
    },
  );

  // Auditado nos DOIS desfechos: a tentativa é o fato, e a razão da recusa é o
  // que responde depois "por que o aviso não sai daqui".
  void audit({
    action: "ai.case_alert_test_sent",
    organizationId: orgId,
    actorUserId: authz.user.id,
    resourceType: "config_aviso_de_caso",
    resourceId: orgId,
    metadata: {
      destino_mascarado: mascara(cfg.telefone_destino),
      canal: cfg.channel_session_id,
      enviado: resultado.enviado,
      ...(resultado.enviado ? {} : { motivo: resultado.codigo }),
    },
  });

  return ok(resultado, { requestId });
}
