/** Capacidades de PRIVACIDADE — LEITURA dos pedidos de titular, e só. */
import { z } from "zod";

import type { McpToolDefinition } from "../types";

const inputShape = {
  contact_id: z
    .string()
    .uuid()
    .optional()
    .describe("Filters by a contact. Without it, it returns the organization's open requests."),
  limite: z.number().int().min(1).max(50).optional().default(20),
};

export const crmListPrivacyRequests: McpToolDefinition<typeof inputShape> = {
  name: "crm_list_privacy_requests",
  description:
    "Lists the organization's privacy requests (LGPD) — data export or deletion — with type, status, when it arrived and the deadline. It does NOT execute anything: it's a read. Use it so you don't insist with someone who asked for deletion and to explain the deadline to anyone asking about their own request. In a support conversation, it returns only the requests of this conversation's contact.",
  inputSchema: inputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  // LGPD nunca é bloqueada: o prazo do titular corre com a empresa suspensa.
  permiteOrgSuspensa: true,
  handler: async (input, ctx) => {
    // Este é o dado mais sensível do pacote: um pedido de EXCLUSÃO aberto é o
    // que diz ao modelo "não insista com esta pessoa".
    const doTurno = ctx.contatoDoTurno;
    if (doTurno && input.contact_id && input.contact_id !== doTurno) {
      return {
        permitido: false,
        motivo: "fora_da_conversa",
        mensagem:
          "this conversation is with another person — the privacy request of a customer who isn't this conversation's isn't yours to see; carry on the conversation with whoever is talking.",
      };
    }

    let q = ctx.supabase
      .from("lgpd_requests")
      .select("id, request_type, source, contact_id, status, received_at, due_at, completed_at, emergency, scope")
      .eq("organization_id", ctx.organizationId)
      .order("received_at", { ascending: false })
      .limit(input.limite);

    // O contato efetivo vai NO `WHERE`, e não num recorte depois dele:
    const contatoEfetivo = doTurno ?? input.contact_id;
    if (contatoEfetivo) q = q.eq("contact_id", contatoEfetivo);

    const { data, error } = await q;
    if (error) throw new Error(`listar_pedidos_de_privacidade_falhou: ${error.message}`);

    const linhas = data ?? [];
    // O modelo precisa da CONSEQUÊNCIA, não só do estado: "existe pedido de
    // exclusão aberto" tem que virar "não insista com esta pessoa".
    const exclusaoAberta = linhas.some(
      (l) => l.request_type === "redact" && l.status !== "completed" && l.status !== "rejected",
    );

    return {
      pedidos: linhas,
      ...(exclusaoAberta
        ? {
            atencao:
              "there's an open deletion request: don't send campaigns or follow-ups to this contact, and don't ask for new data.",
          }
        : {}),
    };
  },
};
