/**
 * MCP write tool — crm_publish_whatsapp_status (#3397).
 *
 * Publica uma IMAGEM no Status de UM número do CRM, a pedido de um sistema
 * externo, depois da aprovação do dono. Nada de envio novo: o caminho é a sessão
 * que o CRM já gerencia (QR, saúde, reconexão).
 *
 * ─── O que este arquivo NÃO faz ─────────────────────────────────────────────
 *
 * Não fala com provedor nenhum. A publicação atravessa
 * `publicarStatusDoWhatsapp` (`lib/channels/publicacao-de-status.ts`), que
 * pergunta a CAPABILITY do canal (`statusUpdates`), confere `canalDesativado` e
 * chama o `publishStatus` do adapter. Antes disto, a ferramenta pegava o
 * cliente do provedor direto — era a única saída do produto fora do seam, e o
 * preço era só funcionar no transporte que ela nomeava.
 *
 * O que sobra aqui, e é de quem ENTRA pela porta de token: o freio anti-ban do
 * número (mesmo `ritmo-do-envio-por-token` do envio de mensagem) e as duas
 * travas de público — sem lista, o Status iria para todos os contatos do
 * número, então "todos" precisa ser dito.
 */
import { z } from "zod";

import { publicarStatusDoWhatsapp } from "@/lib/channels/publicacao-de-status";
import {
  depsDoRitmo,
  registrarEnvioPorToken,
  segurarEnvioPorToken,
  type EnvioSegurado,
} from "@/lib/messaging/ritmo-do-envio-por-token";
import { createAdminClient } from "@/lib/supabase/admin";
import type { McpToolDefinition } from "../types";

// ~6 MB de base64 ≈ 4,5 MB de imagem: sobra para um JPEG 9:16 e barra upload absurdo.
const MAX_BASE64 = 6_000_000;

const inputShape = {
  channel_session_id: z.string().uuid().describe("Channel session (number) whose Status will be posted."),
  image_base64: z.string().min(100).max(MAX_BASE64).describe("Image in base64, without the `data:` prefix."),
  image_mime: z.enum(["image/jpeg", "image/png"]).optional().default("image/jpeg"),
  caption: z.string().max(1000).optional().describe("Short caption that accompanies the image."),
  contacts: z
    .array(z.string().min(8).max(20))
    .max(500)
    .optional()
    .describe("Phone numbers that will see the Status (with country code; the mask is ignored). Those who asked to opt out, were anonymized or are personal contacts are left out, and `excluded_opt_out` says how many."),
  all_contacts: z
    .boolean()
    .optional()
    .describe("true = all of the number's contacts. The connection needs to keep history. Only use it with the owner's explicit authorization."),
  idempotency_key: z.string().min(1).max(200).optional().describe("Deduplication (24h): the same key returns the previous post."),
};

export const crmPublishWhatsappStatus: McpToolDefinition<typeof inputShape> = {
  name: "crm_publish_whatsapp_status",
  description:
    "Posts an IMAGE to the WhatsApp Status of the number `channel_session_id`. Provide `contacts` (phone numbers that will see it) or `all_contacts: true` (all contacts) — one of the two is required. Only use it after the owner approves the post. Provide `idempotency_key` so it isn't posted twice on a retry (TTL 24h).",
  inputSchema: inputShape,
  category: "write",
  requiresRole: "manager",
  requiresScope: "mcp:write",
  // Lista do que FICA, e não do que sai: campo novo não entra na auditoria sem
  // alguém decidir. Telefone e legenda são dado de terceiro, e `api_audit_log` é
  // append-only: o que entra lá não sai por pedido de LGPD.
  redigirParaAuditoria: (args) => ({
    channel_session_id: args.channel_session_id,
    audience: args.all_contacts === true ? "todos" : "contatos",
    contacts_count: Array.isArray(args.contacts) ? args.contacts.length : 0,
    caption_present: typeof args.caption === "string" && args.caption.trim().length > 0,
  }),
  handler: async (input, ctx) => {
    // Freio anti-ban do número: o MCP é sempre token, e o teto de chamadas do
    // token não sabe de warm-up nem de teto diário do número.
    const ritmo = await depsDoRitmo(createAdminClient());
    let segurado: EnvioSegurado = null;

    const publicacao = await publicarStatusDoWhatsapp({
      db: ctx.supabase,
      organizationId: ctx.organizationId,
      canalId: input.channel_session_id,
      imagem: { mime: input.image_mime, base64: input.image_base64 },
      legenda: input.caption,
      contatos: input.contacts,
      todos: input.all_contacts,
      idempotencyKey: input.idempotency_key,
      freio: {
        segurar: async () => {
          segurado = await segurarEnvioPorToken(ritmo, {
            organizationId: ctx.organizationId,
            channelSessionId: input.channel_session_id,
            requestId: ctx.requestId,
          });
        },
        registrar: () => registrarEnvioPorToken(ritmo, ctx.organizationId, segurado, "sent"),
      },
    });

    return {
      published: true,
      status_id: publicacao.statusId,
      audience: publicacao.publico,
      excluded_opt_out: publicacao.excluidos,
      deduplicated: publicacao.deduplicado,
    };
  },
};
