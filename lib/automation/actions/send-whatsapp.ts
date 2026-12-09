import { assertCalendarEffectSupabase } from "@/lib/calendar/efeito";
import { calendarProtectionSupabase } from "@/lib/calendar/protecao-followup";
import {
  CalendarSkipError,
  MOTIVO_DO_PULO,
  decideAtSend,
  readSendChoice,
  type SendChoice,
} from "@/lib/calendar/escolha-no-envio";
import { registerAction } from "@/lib/automation/actions";
import type { ActionCtx, ActionResultDetail } from "@/lib/automation/types";
import { sendInstant } from "@/lib/automation/instante-do-envio";
import { renderTemplate } from "@/lib/automation/template";
import { serviceForAutomation } from "@/lib/customer-service/origem-automacao";
import { checkDailyLimit, spaceOutSend } from "@/lib/automation/throttle";
import { deferUntilWindowOpens } from "@/lib/automation/janela-do-canal";
import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { reportSend, type SentMessage } from "@/lib/automation/desfecho-do-envio";
import { checkContactGuards } from "@/lib/automation/guarda-do-contato";
import { classifyMediaWithCaption, type MediaTypeWithCaption } from "@/lib/messaging/media/midia-com-legenda";
import { outOfWindowMediaRejection } from "@/lib/messaging/media/recusa-de-midia-fora-da-janela";
import { errorMessage } from "@/lib/automation/actions/erro-legivel";

async function postponeUntil(ctx: ActionCtx, config: Record<string, unknown>): Promise<string | null> {
  const choice = readSendChoice(config);
  const contactLocal = checkContactGuards(ctx);

  if (!contactLocal.ok) return null;
  const protection = (await calendarProtectionSupabase(ctx.admin, ctx.organizationId, [contactLocal.contact.id])).get(contactLocal.contact.id)!;
  if (protection.motivo === "leitura_indisponivel") throw new Error("agenda_read_failed");

  const decision = decideAtSend(protection, choice);
  if (decision.acao === "adiar") return decision.reavaliar_em;
  if (decision.acao === "pular") ctx.anotarPuloPelaAgenda?.(decision.appointment_id);
  const sessionId = typeof config.channel_session_id === "string" ? config.channel_session_id : null;
  if (!sessionId) return null;



  const outsideOfWindow = await deferUntilWindowOpens(ctx.admin, ctx.organizationId, sessionId);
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
  let media: { type: MediaTypeWithCaption; mime: string } | null = null;
  if (mediaUrl) {
    const classificada = classifyMediaWithCaption(mediaUrl);
    if (!classificada.ok) {
      return { type: "send_whatsapp_message", status: "failed", error: classificada.motivo };
    }
    media = { type: classificada.type, mime: classificada.mime };
  }


  const guarda = checkContactGuards(ctx);
  if (!guarda.ok) return { type: "send_whatsapp_message", status: "skipped", detail: { reason: guarda.reason } };
  const contact = guarda.contact;



  const choice: SendChoice = readSendChoice(config);
  const contextOfSending = { organizationId: ctx.organizationId, contactId: contact.id, escolhaNoEnvio: choice };



  if (ctx.puloCongeladoPelaAgenda) {
    return {
      type: "send_whatsapp_message",
      status: "skipped",
      detail: { reason: MOTIVO_DO_PULO, appointment_id: ctx.puloCongeladoPelaAgenda.appointment_id },
    };
  }
  try {
    await assertCalendarEffectSupabase(ctx.admin, contextOfSending);
    const boundary = await serviceForAutomation(ctx, contact.id, sessionId);
    const conversationId = boundary.conversation_id;


    if (media) {
      const refusal = await outOfWindowMediaRejection(ctx.admin, {
        organizationId: ctx.organizationId,
        conversationId,
        agora: new Date(),
      });
      if (refusal) return { type: "send_whatsapp_message", status: "failed", error: refusal };
    }
    await spaceOutSend(sessionId);


    const now = await sendInstant(ctx.admin, ctx.organizationId, template);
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

    return await reportSend(ctx, "send_whatsapp_message", message as unknown as SentMessage, conversationId);
  } catch (err) {


    if (err instanceof CalendarSkipError) {
      return {
        type: "send_whatsapp_message",
        status: "skipped",
        detail: { reason: MOTIVO_DO_PULO, appointment_id: err.protection.appointment_id },
      };
    }
    return {
      type: "send_whatsapp_message",
      status: "failed",
      error: errorMessage(err),
    };
  }
}

registerAction({ type: "send_whatsapp_message", postponeUntil, execute });
