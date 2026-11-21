/**
 * Ação `define_sector` (#3881) — a automação coloca a conversa num SETOR de
 * atendimento.
 */
import { registerAction } from "@/lib/automation/actions";
import type { ActionCtx, ActionResultDetail } from "@/lib/automation/types";
import { definirSetorDaConversa } from "@/lib/atendimento/setor-da-conversa";
import { logger } from "@/lib/logger";

/** Os status em que a conversa ainda aceita ser classificada. */
const STATUS_ENCERRADOS = ["closed", "archived"] as const;

/** O que o evento pode entregar de graça — o caminho de `message.received`. */
function conversaDoEvento(ctx: ActionCtx): string | null {
  const doPayload = ctx.event.payload?.conversation_id;
  return typeof doPayload === "string" ? doPayload : null;
}

/**
 * A conversa aberta mais recente do contato. Só quando o evento não traz a
 * conversa (negócio, contato, compromisso):
 */
async function conversaAbertaDoContato(ctx: ActionCtx, contactId: string): Promise<string | null> {
  const { data, error } = await ctx.admin
    .from("conversations")
    .select("id, status, last_message_at")
    .eq("organization_id", ctx.organizationId)
    .eq("contact_id", contactId)
    .not("status", "in", `(${STATUS_ENCERRADOS.join(",")})`)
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
    // Ação sem destino salva no editor e falha no disparo é a regra quebrada que
    // ninguém percebe; a falha é NOMEADA para o operador corrigir a regra.
    return { type: "define_sector", status: "failed", error: "sector_id_ausente" };
  }

  const doEvento = conversaDoEvento(ctx);
  const contactId = (ctx.context.contact as { id?: string } | undefined)?.id ?? null;
  const conversaId = doEvento ?? (contactId ? await conversaAbertaDoContato(ctx, contactId) : null);
  if (!conversaId) {
    // Negócio sem contato, contato sem conversa: não há onde gravar.
    return { type: "define_sector", status: "skipped", detail: { reason: "sem_conversa" } };
  }

  const resultado = await definirSetorDaConversa({
    // Service role: a regra não tem sessão. Quem autoriza é o motor (regra
    // criada por manager+) e a régua confere organização, conversa e setor.
    db: ctx.admin,
    organizationId: ctx.organizationId,
    conversationId: conversaId,
    sectorId,
    origem: "automacao",
    sobrescreverSetorManual: config.sobrescrever_setor_manual === true,
    ator: { tipo: "automacao", id: ctx.ruleId },
    requestId: ctx.requestId,
  });

  if (!resultado.ok) {
    // Recusa NOMEADA, com o motivo no run e na Atividade: setor inexistente,
    // conversa encerrada e setor definido à mão são coisas diferentes, e o …
    const detalhe: Record<string, unknown> = {
      conversa_id: conversaId,
      conversa_de: doEvento ? "evento" : "contato",
      motivo: resultado.motivo,
    };
    const statusDaRecusa = resultado.motivo === "conversa_nao_encontrada" ? "skipped" : "failed";
    return {
      type: "define_sector",
      status: statusDaRecusa,
      error: resultado.motivo,
      detail: detalhe,
    };
  }

  return {
    type: "define_sector",
    status: "success",
    detail: {
      conversa_id: conversaId,
      conversa_de: doEvento ? "evento" : "contato",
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
