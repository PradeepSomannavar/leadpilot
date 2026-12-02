import { assertAgendaEffectSupabase } from "@/lib/agenda/efeito";
import { protecaoAgendaSupabase } from "@/lib/agenda/protecao-followup";
import {
  AgendaPuladoError,
  MOTIVO_DO_PULO,
  decidirNoEnvio,
  lerEscolhaNoEnvio,
  type EscolhaNoEnvio,
} from "@/lib/agenda/escolha-no-envio";
import { registerAction } from "@/lib/automation/actions";
import type { ActionCtx, ActionResultDetail } from "@/lib/automation/types";
import { instanteDoEnvio } from "@/lib/automation/instante-do-envio";
import { renderTemplate } from "@/lib/automation/template";
import { serviceForAutomation } from "@/lib/atendimento/origem-automacao";
import { checkDailyLimit, espacarEnvio } from "@/lib/automation/throttle";
import { adiarAteAJanelaAbrir } from "@/lib/automation/janela-do-canal";
import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { reportarEnvio, type MensagemEnviada } from "@/lib/automation/desfecho-do-envio";
import { checarGuardasDeContato } from "@/lib/automation/guarda-do-contato";
import { classificarMidiaComLegenda, type TipoDeMidiaComLegenda } from "@/lib/messaging/media/midia-com-legenda";
import { recusaDeMidiaForaDaJanela } from "@/lib/messaging/media/recusa-de-midia-fora-da-janela";
import { mensagemDeErro } from "@/lib/automation/actions/erro-legivel";

async function postponeUntil(ctx: ActionCtx, config: Record<string, unknown>): Promise<string | null> {
  const choice = lerEscolhaNoEnvio(config);
  const contactLocal = checarGuardasDeContato(ctx);

  if (!contactLocal.ok) return null;
  const protection = (await protecaoAgendaSupabase(ctx.admin, ctx.organizationId, [contactLocal.contact.id])).get(contactLocal.contact.id)!;
  if (protection.motivo === "leitura_indisponivel") throw new Error("agenda_read_failed");

  const decision = decidirNoEnvio(protection, choice);
  if (decision.acao === "adiar") return decision.reavaliar_em;
  if (decision.acao === "pular") ctx.anotarPuloPelaAgenda?.(decision.appointment_id);
  const sessionId = typeof config.channel_session_id === "string" ? config.channel_session_id : null;
  if (!sessionId) return null;



  const outsideOfWindow = await adiarAteAJanelaAbrir(ctx.admin, ctx.organizationId, sessionId);
  if (outsideOfWindow) return outsideOfWindow;

  const daily = await checkDailyLimit(ctx.admin, ctx.organizationId, sessionId);
  return daily.allowed ? null : (daily.retry_at ?? null);
}

async function execute(ctx: ActionCtx, config: Record<string, unknown>): Promise<ActionResultDetail> {
  const sessionId = typeof config.channel_session_id === "string" ? config.channel_session_id : null;
  const template = typeof config.template === "string" ? config.template : null;
  if (!sessionId || !template) {
    return { type: "send_whatsapp_message", status: "failed", error: "missing_config" };
  }


  const mediaUrl =
    typeof config.media_url === "string" && config.media_url.trim() ? config.media_url.trim() : null;
  let media: { type: TipoDeMidiaComLegenda; mime: string } | null = null;
  if (mediaUrl) {
    const classificada = classificarMidiaComLegenda(mediaUrl);
    if (!classificada.ok) {
      return { type: "send_whatsapp_message", status: "failed", error: classificada.motivo };
    }
    media = { type: classificada.type, mime: classificada.mime };
  }


  const guarda = checarGuardasDeContato(ctx);
  if (!guarda.ok) return { type: "send_whatsapp_message", status: "skipped", detail: { reason: guarda.reason } };
  const contact = guarda.contact;



  const choice: EscolhaNoEnvio = lerEscolhaNoEnvio(config);
  const contextOfSending = { organizationId: ctx.organizationId, contactId: contact.id, escolhaNoEnvio: choice };



  if (ctx.puloCongeladoPelaAgenda) {
    return {
      type: "send_whatsapp_message",
      status: "skipped",
      detail: { reason: MOTIVO_DO_PULO, appointment_id: ctx.puloCongeladoPelaAgenda.appointment_id },
    };
  }
  try {
    await assertAgendaEffectSupabase(ctx.admin, contextOfSending);
    const boundary = await serviceForAutomation(ctx, contact.id, sessionId);
    const conversationId = boundary.conversation_id;


    if (media) {
      const refusal = await recusaDeMidiaForaDaJanela(ctx.admin, {
        organizationId: ctx.organizationId,
        conversationId,
        agora: new Date(),
      });
      if (refusal) return { type: "send_whatsapp_message", status: "failed", error: refusal };
    }
    await espacarEnvio(sessionId);


    const now = await instanteDoEnvio(ctx.admin, ctx.organizationId, template);
    const body = renderTemplate(template, ctx.context, undefined, now);
    const message = await sendMessageHandler(
      ctx.admin,
      {
        organization_id: ctx.organizationId,
        serviceBoundary: boundary,
        proactiveContext: contextOfSending,
        actor: { type: "webhook_source", id: ctx.ruleId },
        requestId: `rule:${ctx.ruleId}`,
      },


      (media
        ? {
            conversation_id: conversationId,
            type: media.type,
            body,
            media_url: mediaUrl,
            media_mime: media.mime,
          }
        : { conversation_id: conversationId, type: "text", body }) as Parameters<typeof sendMessageHandler>[2],
    );

    return await reportarEnvio(ctx, "send_whatsapp_message", message as unknown as MensagemEnviada, conversationId);
  } catch (err) {


    if (err instanceof AgendaPuladoError) {
      return {
        type: "send_whatsapp_message",
        status: "skipped",
        detail: { reason: MOTIVO_DO_PULO, appointment_id: err.protection.appointment_id },
      };
    }
    return {
      type: "send_whatsapp_message",
      status: "failed",
      error: mensagemDeErro(err),
    };
  }
}

registerAction({ type: "send_whatsapp_message", postponeUntil, execute });
