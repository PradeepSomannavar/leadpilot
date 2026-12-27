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
  permiteOrgSuspensa: true,
  handler: async (input, ctx) => {
    const ofShift = ctx.contatoDoTurno;
    if (ofShift && input.contact_id && input.contact_id !== ofShift) {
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

    const contactEffective = ofShift ?? input.contact_id;
    if (contactEffective) q = q.eq("contact_id", contactEffective);

    const { data, error } = await q;
    if (error) throw new Error(`listar_pedidos_de_privacidade_falhou: ${error.message}`);

    const rows = data ?? [];
    const deletionOpen = rows.some(
      (l) => l.request_type === "redact" && l.status !== "completed" && l.status !== "rejected",
    );

    return {
      pedidos: rows,
      ...(deletionOpen
        ? {
            atencao:
              "there's an open deletion request: don't send campaigns or follow-ups to this contact, and don't ask for new data.",
          }
        : {}),
    };
  },
};
