"use server";

/**
 * Lista, para o EDITOR do agente, as ferramentas que o servidor MCP externo da
 * organização anuncia — no formato pronto para virar `tool_ids` (#2147, item 6).
 */
import { loadAuthUser, resolveActiveOrg } from "@/lib/auth/server";
import { regraPlatformAdmin } from "@/lib/extensions/http";
import { supportWriteError } from "@/lib/impersonate/support";
import { carregarServidorMcpExterno } from "@/lib/mcp/servidor-externo/carregar";
import { toolIdRemoto, type MarcaRemota } from "@/lib/mcp/servidor-externo/ids";
import { hostDoEndpoint } from "@/lib/mcp/servidor-externo/registro";
import { createAdminClient } from "@/lib/supabase/admin";

/** Uma ferramenta anunciada, com os `tool_id`s que o administrador pode marcar. */
export interface OpcaoRemotaParaOEditor {
  /** Nome da tool no servidor remoto. */
  nome: string;
  descricao: string | null;
  /** Os ids prontos para o `tool_ids` — um por marca aceita. */
  ids: string[];
  /** Se o servidor DECLAROU `annotations.readOnlyHint === true`. */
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

  // Mesma barreira de suporte das actions de escrita desta pasta:
  if (supportWriteError(user.support)) return { ok: false, error: "forbidden_role" };

  const regra = await regraPlatformAdmin(user);
  if (!regra.ok) {
    return {
      ok: false,
      error:
        regra.codigo === "upstream_unavailable"
          ? "upstream_unavailable"
          : regra.codigo === "mfa_required"
            ? "mfa_required"
            : "forbidden_role",
    };
  }

  const org = await resolveActiveOrg(user);
  if (!org) return { ok: false, error: "forbidden_tenant" };

  // `null` cobre os três motivos de não haver o que listar: sem registro, turno
  // com contato (que não é o caso aqui) e servidor que não respondeu.
  const montado = await carregarServidorMcpExterno(createAdminClient(), org.orgId);
  if (!montado) return { ok: false, error: "sem_servidor" };

  const ferramentas = montado.ferramentas.map((ferramenta) => {
    const declarada = ferramenta.somenteLeitura === true;
    // Só a ferramenta DECLARADA pode nascer marcada como leitura; a que não
    // declarou só admite a marca `escrita`.
    const marcas: MarcaRemota[] = declarada ? ["leitura", "escrita"] : ["escrita"];
    return {
      nome: ferramenta.name,
      descricao: ferramenta.description ?? null,
      ids: marcas.map((marca) => toolIdRemoto(ferramenta.name, marca)),
      declaradaLeitura: declarada,
    };
  });

  return { ok: true, host: hostDoEndpoint(montado.servidor.endpoint), ferramentas };
}
