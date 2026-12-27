
import { registerAction } from "@/lib/automation/actions";
import type { ActionCtx, ActionResultDetail } from "@/lib/automation/types";
import { setConversationDepartment } from "@/lib/customer-service/sector-of-the-conversation";
import { logger } from "@/lib/logger";


const CLOSED_STATUSES = ["closed", "archived"] as const;


function conversationOfEvent(ctx: ActionCtx): string | null {
  const ofPayload = ctx.event.payload?.conversation_id;
  return typeof ofPayload === "string" ? ofPayload : null;
}


async function conversationOpenOfContact(ctx: ActionCtx, contactId: string): Promise<string | null> {
  const { data, error } = await ctx.admin
    .from("conversations")
    .select("id, status, last_message_at")
    .eq("organization_id", ctx.organizationId)
    .eq("contact_id", contactId)
    .not("status", "in", `(${CLOSED_STATUSES.join(",")})`)
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    logger.warn("[automation.define_sector] não foi possível ler a conversa do contato", {
      organization_id: ctx.organizationId,
      contact_id: contactId,
      error: error.message,
    });
    return null;
  }
  return (data as { id?: string } | null)?.id ?? null;
}

async function execute(ctx: ActionCtx, config: Record<string, unknown>): Promise<ActionResultDetail> {
  const sectorId = typeof config.sector_id === "string" ? config.sector_id : null;
  if (!sectorId) {


    return { type: "define_sector", status: "failed", error: "sector_id_ausente" };
  }

  const ofEvent = conversationOfEvent(ctx);
  const contactId = (ctx.context.contact as { id?: string } | undefined)?.id ?? null;
  const conversationId = ofEvent ?? (contactId ? await conversationOpenOfContact(ctx, contactId) : null);
  if (!conversationId) {

    return { type: "define_sector", status: "skipped", detail: { reason: "sem_conversa" } };
  }

  const resultado = await setConversationDepartment({


    // Service role: a regra não tem sessão. Quem autoriza é o motor (regra
    // criada por manager+) e a régua confere organização, conversa e setor.
    db: ctx.admin,
    organizationId: ctx.organizationId,
    conversationId: conversationId,
    sectorId,
    origem: "automacao",
    sobrescreverSetorManual: config.sobrescrever_setor_manual === true,
    ator: { tipo: "automacao", id: ctx.ruleId },
    requestId: ctx.requestId,
  });

  if (!resultado.ok) {


    const detail: Record<string, unknown> = {
      conversa_id: conversationId,
      conversa_de: ofEvent ? "evento" : "contato",
      motivo: resultado.motivo,
    };
    const refusalStatus = resultado.motivo === "conversa_nao_encontrada" ? "skipped" : "failed";
    return {
      type: "define_sector",
      status: refusalStatus,
      error: resultado.motivo,
      detail: detail,
    };
  }

  return {
    type: "define_sector",
    status: "success",
    detail: {
      conversa_id: conversationId,
      conversa_de: ofEvent ? "evento" : "contato",
      de: resultado.de,
      para: resultado.para,
      mudou: resultado.mudou,
      redistribuiu: resultado.redistribuiu,
      explicacao: resultado.mudou
        ? "The conversation was classified into the rule's department."
        : "The conversation was already in this department — nothing changed.",
    },
  };
}

registerAction({ type: "define_sector", execute });
