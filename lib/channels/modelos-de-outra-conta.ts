/**
 * MODELO DE OUTRA CONTA SAI DA CONEXÃO, E QUEM OPERA FICA SABENDO NA HORA.
 *
 * Modelo aprovado pertence a uma conta de WhatsApp Business ESPECÍFICA, não à
 * linha da conexão: reapontada para outra conta, a linha seguia listando como
 * aprovado o que a plataforma recusa no envio. Conectar e Sincronizar passam
 * por aqui, e `neq(waba_id)` restringe ao que não é da conta atual: o que é
 * dela nunca sai, mesmo que o provedor não o tenha devolvido.
 *
 * ─── Por que a limpeza não pode ser calada ──────────────────────────────────
 *
 * Apagar o modelo zera, pela FK, o escolhido no aviso à equipe e no lembrete da
 * Agenda. O follow-up aponta por id, sem FK, e o plano B dele morre sem lançar
 * (`lib/followup/modelos-citados.ts`): segue para a IA, e com a janela fechada
 * nada sai e ninguém é avisado. Por isso o aviso nasce no momento da troca, e
 * não quando algo tenta sair. O kind leva à aba de modelos do parceiro
 * (`lib/ai/inbox-destino.ts`), onde o operador sincroniza a conta atual.
 *
 * ─── E a limpeza pode falhar por causa de outra tabela ──────────────────────
 *
 * O SET NULL da FK dispara `trg_calendar_service_type_guard`, que recusa o
 * UPDATE de um serviço ativo sem agenda ou sem profissional válido, e um
 * profissional revogado deixa o serviço nesse estado. Um único tipo assim
 * derruba a limpeza INTEIRA, a cada tentativa
 * (`tests/invariants/modelo-de-outra-conta-e-o-servico-da-agenda.test.ts`).
 *
 * Falha aqui nunca desfaz a conexão nem a sincronização: um modelo velho a mais
 * é ruim, uma conexão que não fecha é pior. Mas fica na Central, não só no log,
 * e o aviso se fecha sozinho na primeira limpeza que passar (DoD 13).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

import { registrarAviso } from "./zernio/avisos";

export const AVISO_MODELOS_SAIRAM = "The previous account's templates left this connection";
export const AVISO_MODELOS_FICARAM = "The previous account's templates are still on this connection";

const KIND = "channel_template_review" as const;

function corpoDosQueSairam(quantos: number): string {
  const oQueSaiu =
    quantos === 1
      ? "1 template from the previous account left"
      : `${quantos} templates from the previous account left`;
  return (
    `This connection moved to another account, and ${oQueSaiu}: the platform would refuse them when sending. Whoever used one of them was left without a template. Sync the current account's templates and choose again in the team notification, the Calendar reminder and the follow-up steps.`
  );
}

const CORPO_DOS_QUE_FICARAM =
  "This connection moved to another account, but the previous one's templates couldn't leave: they stay in the list and the platform refuses them when sending. If there's an active Calendar service without hours or without a valid professional, fix it first: while it's like that, the database refuses the cleanup. Then click Sync. The warning closes when the cleanup goes through.";

async function avisar(admin: SupabaseClient, organizationId: string, title: string, body: string) {
  try {
    await registrarAviso(admin, organizationId, { kind: KIND, severity: "warn", title, body });
  } catch (err) {
    logger.warn("[channels.modelos] aviso na Central não foi aberto", {
      detail: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * Tira da conexão os modelos que não são da conta atual e devolve quantos saíram
 * (zero quando a limpeza falhou: quem chama audita só o que de fato apagou).
 * NUNCA lança: quem chama está fechando uma conexão ou uma sincronização.
 */
export async function limparModelosDeOutraConta(
  admin: SupabaseClient,
  alvo: { organizationId: string; sessionId: string; accountId: string },
): Promise<number> {
  let apagados: number;
  try {
    const { error, count } = await admin
      .from("meta_templates")
      .delete({ count: "exact" })
      .eq("organization_id", alvo.organizationId)
      .eq("channel_session_id", alvo.sessionId)
      .neq("waba_id", alvo.accountId);
    if (error) throw new Error(error.message);
    apagados = count ?? 0;
  } catch (err) {
    logger.warn("[channels.modelos] modelos de outra conta não foram limpos", {
      session_id: alvo.sessionId,
      detail: err instanceof Error ? err.message : String(err),
    });
    await avisar(admin, alvo.organizationId, AVISO_MODELOS_FICARAM, CORPO_DOS_QUE_FICARAM);
    return 0;
  }

  try {
    const { error } = await admin
      .from("agent_inbox_items")
      .update({ status: "resolved", resolved_at: new Date().toISOString() })
      .eq("organization_id", alvo.organizationId)
      .eq("kind", KIND)
      .eq("title", AVISO_MODELOS_FICARAM)
      .eq("status", "open");
    if (error) throw new Error(error.message);
  } catch (err) {
    logger.warn("[channels.modelos] aviso da limpeza não foi fechado", {
      session_id: alvo.sessionId,
      detail: err instanceof Error ? err.message : String(err),
    });
  }

  if (apagados > 0) {
    await avisar(admin, alvo.organizationId, AVISO_MODELOS_SAIRAM, corpoDosQueSairam(apagados));
  }
  return apagados;
}
