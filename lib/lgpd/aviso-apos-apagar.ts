
import type { SupabaseClient } from "@supabase/supabase-js";

import { outputBranding } from "@/lib/branding/saida";
import { organizationProfile } from "@/lib/legal/perfil-do-pais";
import { logger } from "@/lib/logger";
import { EmailNotConfigured } from "@/lib/lgpd/email-delivery";
import { oneMonthDeadline, sendArt12Notice } from "@/lib/lgpd/avisos-do-artigo-12";

export interface NoticeRequest {
  organizationId: string;
  requestId: string;

  emailTitular: string | null;

  recebidoEm: Date;
}

export interface NoticeResult {
  enviado: boolean;

  motivo: string | null;
  mensagemId: string | null;
}

export async function notifyDataSubjectAfterErasure(
  admin: SupabaseClient,
  request: NoticeRequest,
): Promise<NoticeResult> {
  const email = (request.emailTitular ?? "").trim();
  if (email === "") {
    return { enviado: false, motivo: "titular_sem_email", mensagemId: null };
  }

  try {
    const [profile, brand] = await Promise.all([
      organizationProfile(admin, request.organizationId),
      outputBranding(request.organizationId, { semMemo: true }),
    ]);

    const { messageId } = await sendArt12Notice(
      {
        desfecho: "apagamento",
        requestId: request.requestId,
        marca: brand,
        perfil: profile,
        prazoDeUmMes: oneMonthDeadline(request.recebidoEm),
        recebidoEm: request.recebidoEm,
        fuso: undefined,
      },
      email,
    );

    return { enviado: true, motivo: null, mensagemId: messageId };
  } catch (err) {


    const reason = err instanceof EmailNotConfigured ? "email_nao_configurado" : "falha_no_envio";

    logger.warn("[lgpd] aviso do art. 12.º após o apagamento não saiu", {
      organization_id: request.organizationId,
      request_short: request.requestId.slice(0, 8),
      motivo: reason,
      erro: err instanceof Error ? err.message : String(err),
    });
    return { enviado: false, motivo: reason, mensagemId: null };
  }
}
