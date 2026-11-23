"use server";

/**
 * Lists, for the agent EDITOR, the tools the organization's external MCP server
 * announces — in the format ready to become `tool_ids` (#2147, item 6).
 */
import { loadAuthUser, resolveActiveOrg } from "@/lib/auth/server";
import { regraPlatformAdmin } from "@/lib/extensions/http";
import { supportWriteError } from "@/lib/impersonate/support";
import { carregarServidorMcpExterno } from "@/lib/mcp/servidor-externo/carregar";
import { toolIdRemoto, type MarcaRemota } from "@/lib/mcp/servidor-externo/ids";
import { hostDoEndpoint } from "@/lib/mcp/servidor-externo/registro";
import { createAdminClient } from "@/lib/supabase/admin";

/** An announced tool with the `tool_id`s the administrator can select. */
export interface OpcaoRemotaParaOEditor {
  /** Tool name on the remote server. */
  nome: string;
  descricao: string | null;
  /** The IDs ready for `tool_ids` — one per accepted mark. */
  ids: string[];
  /** Whether the server DECLARED `annotations.readOnlyHint === true`. */
  declaradaLeitura: boolean;
}

export type ResultadoDaListagem =
  | { ok: true; host: string; ferramentas: OpcaoRemotaParaOEditor[] }
  | {
      ok: false;
      error:
        | "unauthenticated"
        | "forbidden_role"
        | "upstream_unavailable"
        | "mfa_required"
        | "forbidden_tenant"
        | "sem_servidor";
    };

export async function listarFerramentasMcpExternas(): Promise<ResultadoDaListagem> {
  const user = await loadAuthUser();
  if (!user) return { ok: false, error: "unauthenticated" };

  // Same support barrier as the write actions in this folder:
  if (supportWriteError(user.support)) return { ok: false, error: "forbidden_role" };

  const rule = await regraPlatformAdmin(user);
  if (!rule.ok) {
    return {
      ok: false,
      error:
        rule.codigo === "upstream_unavailable"
          ? "upstream_unavailable"
          : rule.codigo === "mfa_required"
            ? "mfa_required"
            : "forbidden_role",
    };
  }

  const org = await resolveActiveOrg(user);
  if (!org) return { ok: false, error: "forbidden_tenant" };

  // `null` covers the three reasons there is nothing to list: no registration,
  // a turn with a contact (not the case here), and a server that did not respond.
  const assembled = await carregarServidorMcpExterno(createAdminClient(), org.orgId);
  if (!assembled) return { ok: false, error: "sem_servidor" };

  const tools = assembled.ferramentas.map((tool) => {
    const declarada = tool.somenteLeitura === true;
    // Only a tool DECLARED as read-only can start checked as read; one that did
    // not declare it accepts only the `escrita` mark.
    const marks: MarcaRemota[] = declarada ? ["leitura", "escrita"] : ["escrita"];
    return {
      nome: tool.name,
      descricao: tool.description ?? null,
      ids: marks.map((mark) => toolIdRemoto(tool.name, mark)),
      declaradaLeitura: declarada,
    };
  });

  return { ok: true, host: hostDoEndpoint(assembled.servidor.endpoint), ferramentas: tools };
}
