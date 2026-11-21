/** O AVISO DEPOIS DE APAGAR — o art. 12.º, n.º 3 do RGPD (só fora do Brasil). */
import type { SupabaseClient } from "@supabase/supabase-js";

import { marcaDaSaida } from "@/lib/branding/saida";
import { perfilDaOrganizacao } from "@/lib/legal/perfil-do-pais";
import { logger } from "@/lib/logger";
import { EmailNotConfigured } from "@/lib/lgpd/email-delivery";
import { prazoDeUmMes, sendAvisoArt12 } from "@/lib/lgpd/avisos-do-artigo-12";

export interface PedidoDeAviso {
  organizationId: string;
  requestId: string;
  /** O endereço do titular, lido pelo chamador ANTES da cascata zerar o contato. */
  emailTitular: string | null;
  /** Recebimento do pedido — de onde o prazo de um mês é contado. */
  recebidoEm: Date;
}

export interface ResultadoDoAviso {
  enviado: boolean;
  /** `null` quando enviado; a razão legível quando não. */
  motivo: string | null;
  mensagemId: string | null;
}

export async function avisarTitularAposApagamento(
  admin: SupabaseClient,
  pedido: PedidoDeAviso,
): Promise<ResultadoDoAviso> {
  const email = (pedido.emailTitular ?? "").trim();
  if (email === "") {
    return { enviado: false, motivo: "titular_sem_email", mensagemId: null };
  }

  try {
    const [perfil, marca] = await Promise.all([
      perfilDaOrganizacao(admin, pedido.organizationId),
      marcaDaSaida(pedido.organizationId, { semMemo: true }),
    ]);

    const { messageId } = await sendAvisoArt12(
      {
        desfecho: "apagamento",
        requestId: pedido.requestId,
        marca,
        perfil,
        prazoDeUmMes: prazoDeUmMes(pedido.recebidoEm),
        recebidoEm: pedido.recebidoEm,
        fuso: undefined,
      },
      email,
    );

    return { enviado: true, motivo: null, mensagemId: messageId };
  } catch (err) {
    // O MOTIVO distingue o que quem opera pode consertar: instalação sem
    // transporte configurado não é a mesma falha de rede que um envio que …
    const motivo = err instanceof EmailNotConfigured ? "email_nao_configurado" : "falha_no_envio";
    // Só o HASH da mensagem: o endereço do titular não entra em log nenhum.
    logger.warn("[lgpd] aviso do art. 12.º após o apagamento não saiu", {
      organization_id: pedido.organizationId,
      request_short: pedido.requestId.slice(0, 8),
      motivo,
      erro: err instanceof Error ? err.message : String(err),
    });
    return { enviado: false, motivo, mensagemId: null };
  }
}
