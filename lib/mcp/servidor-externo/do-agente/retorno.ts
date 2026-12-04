/**
 * A ida e a volta do NAVEGADOR do contato no OAuth por contato — o miolo das
 * duas rotas públicas (`/api/v1/mcp-oauth/iniciar/<state>` e …
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import { logger } from "@/lib/logger";

import {
  clienteDoServidor,
  consumirPedido,
  gravarCredencial,
  pedidoValido,
  urlDeAutorizacaoDoPedido,
} from "./credencial";
import { urlDoCallbackMcp } from "./enderecos";
import { ErroDeOauth, trocarCodigo, type OpcoesDeRede } from "./oauth";
import { lerServidor } from "./registro";

export type DesfechoDoInicio = { ok: true; destino: string } | { ok: false; motivo: "pedido_invalido" | "servidor_indisponivel" };


export async function iniciarAutorizacao(supabase: SupabaseClient, state: string): Promise<DesfechoDoInicio> {
  const request = await pedidoValido(supabase, state);
  if (!request) return { ok: false, motivo: "pedido_invalido" };
  const server = await lerServidor(supabase, request.organizationId, request.servidorId);
  if (!server || !server.ativo || server.modo !== "oauth_por_contato") {
    return { ok: false, motivo: "servidor_indisponivel" };
  }
  const destination = urlDeAutorizacaoDoPedido(server, request);
  return destination ? { ok: true, destino: destination } : { ok: false, motivo: "servidor_indisponivel" };
}

export type DesfechoDoRetorno =
  | "autorizado"
  | "pedido_invalido"
  | "recusado_pelo_contato"
  | "servidor_indisponivel"
  | "troca_falhou";


const CLOSED_STATUSES = new Set(["closed", "resolved", "archived"]);


function issuerNormalized(u: string): string {
  return u.replace(/\/+$/, "");
}

/**
 * A conversa do pedido já encerrou? Então a credencial nasce com a revogação
 * que o gatilho do encerramento teria agendado (agora + retenção) — o gatilho …
 */
async function revocationOfConversationClosed(
  supabase: SupabaseClient,
  organizationId: string,
  conversationId: string | null,
  retentionHours: number,
): Promise<Date | null> {
  if (!conversationId) return null;
  const { data } = await supabase
    .from("conversations")
    .select("status")
    .eq("organization_id", organizationId)
    .eq("id", conversationId)
    .maybeSingle();
  const status = (data as { status?: unknown } | null)?.status;
  if (typeof status !== "string" || !CLOSED_STATUSES.has(status)) return null;
  return new Date(Date.now() + retentionHours * 60 * 60 * 1000);
}


export async function processarRetorno(
  supabase: SupabaseClient,
  parameters: {
    servidor: string | null;
    state: string | null;
    code: string | null;
    error: string | null;
    iss?: string | null;
  },
  options?: OpcoesDeRede,
): Promise<DesfechoDoRetorno> {
  if (!parameters.state) return "pedido_invalido";
  const request = await consumirPedido(supabase, parameters.state);
  if (!request) return "pedido_invalido";
  if (request.servidorId !== parameters.servidor) return "pedido_invalido";

  const server = await lerServidor(supabase, request.organizationId, request.servidorId);
  const customer = server ? clienteDoServidor(server) : null;
  if (!server || !customer || server.modo !== "oauth_por_contato" || !server.ativo) {
    return "servidor_indisponivel";
  }
  if (parameters.iss && server.oauth && issuerNormalized(parameters.iss) !== issuerNormalized(server.oauth.emissor)) {
    return "pedido_invalido";
  }

  if (parameters.error || !parameters.code) {
    void audit({
      action: "contact.mcp_acesso_recusado",
      organizationId: request.organizationId,
      resourceType: "contact",
      resourceId: request.contactId,

      metadata: { servidor_id: server.id, motivo: /^[a-z_]{1,40}$/.test(parameters.error ?? "") ? parameters.error : "sem_code" },
    });
    return "recusado_pelo_contato";
  }

  try {
    const tokens = await trocarCodigo(
      customer,
      {
        code: parameters.code,
        codeVerifier: request.codeVerifier,
        redirectUri: urlDoCallbackMcp(request.servidorId),
        escopos: request.escopos,
      },
      options,
    );
    const revokeAfter = await revocationOfConversationClosed(
      supabase,
      request.organizationId,
      request.conversationId,
      server.retencaoHoras,
    );
    const stored = await gravarCredencial(supabase, server, request.contactId, tokens, { ...options, revogarApos: revokeAfter });
    if (!stored) return "troca_falhou";
    void audit({
      action: "contact.mcp_acesso_autorizado",
      organizationId: request.organizationId,
      resourceType: "contact",
      resourceId: request.contactId,
      metadata: {
        servidor_id: server.id,
        agent_id: server.agentId,
        conversation_id: request.conversationId,
        escopos: tokens.escopos,
      },
    });
    return "autorizado";
  } catch (err) {
    logger.warn("troca do code do OAuth MCP falhou", {
      organization_id: request.organizationId,
      servidor_id: server.id,
      motivo: err instanceof ErroDeOauth ? err.codigo : "desconhecido",
    });
    return "troca_falhou";
  }
}

const TEXTS: Record<DesfechoDoRetorno | "pedido_invalido_inicio", { titulo: string; corpo: string }> = {
  autorizado: { titulo: "Access authorized", corpo: "Done! You can go back to the conversation now." },
  pedido_invalido: {
    titulo: "Link expired or already used",
    corpo: "This authorization link is no longer valid. Go back to the conversation and ask for a new one.",
  },
  pedido_invalido_inicio: {
    titulo: "Link expired or already used",
    corpo: "This authorization link is no longer valid. Go back to the conversation and ask for a new one.",
  },
  recusado_pelo_contato: {
    titulo: "Access not authorized",
    corpo: "No access was granted. If you want, go back to the conversation and ask for a new link.",
  },
  servidor_indisponivel: {
    titulo: "Service unavailable",
    corpo: "Couldn't complete it right now. Go back to the conversation and try again later.",
  },
  troca_falhou: {
    titulo: "Couldn't complete it",
    corpo: "The authorization couldn't be completed. Go back to the conversation and ask for a new link.",
  },
};


export function paginaDoDesfecho(outcome: keyof typeof TEXTS): string {
  const { titulo: title, corpo: body } = TEXTS[outcome];
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title><style>body{font-family:system-ui,sans-serif;background:#f6f6f4;color:#1c1c1a;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:16px}main{max-width:420px;background:#fff;border:1px solid #e3e3df;border-radius:12px;padding:28px}h1{font-size:1.25rem;margin:0 0 8px}p{margin:0;line-height:1.5;color:#4a4a46}@media (prefers-color-scheme:dark){body{background:#151514;color:#ededea}main{background:#1f1f1d;border-color:#33332f}p{color:#b8b8b2}}</style></head><body><main><h1>${title}</h1><p>${body}</p></main></body></html>`;
}
