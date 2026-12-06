"use server";
/**
 * Server actions for the AGENT'S MCP SERVERS (migration 9095) — the
 * "MCP Servers" section of the agent screen.
 */
import { randomUUID } from "node:crypto";

import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { loadAuthUser, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { outputBranding } from "@/lib/branding/saida";
import type { Tables } from "@/lib/database.types";
import { supportWriteError } from "@/lib/impersonate/support";
import { isModuleEnabled } from "@/lib/instalacao/modulos";
import { listServerTools } from "@/lib/mcp/servidor-externo/chamada";
import { clearedSecretColumns, encrypt, last4 } from "@/lib/mcp/servidor-externo/cifra";
import { mcpCallbackUrl } from "@/lib/mcp/servidor-externo/do-agente/enderecos";
import {
  OauthError,
  discover,
  serverHosts,
  registerClient,
  type OauthErrorCode,
} from "@/lib/mcp/servidor-externo/do-agente/oauth";
import {
  ServerInputSchema,
  MAX_SERVERS_PER_AGENT,
  checkServerEndpoint,
  readServer,
  readAgentServers,
  withoutSecret,
  nameSlug,
  type OauthMetadata,
  type AgentServer,
} from "@/lib/mcp/servidor-externo/do-agente/registro";
import { revokeServerAccess } from "@/lib/mcp/servidor-externo/do-agente/revogacao";
import { endpointHost } from "@/lib/mcp/servidor-externo/registro";
import { createAdminClient } from "@/lib/supabase/admin";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ErroDaAcao =
  | "unauthenticated"
  | "forbidden_tenant"
  | "forbidden_role"
  | "validation_failed"
  | "agente_inexistente"
  | "servidor_inexistente"
  | "limite_de_servidores"
  | "endpoint_inseguro"
  | "erro_ao_gravar"
  | "modulo_desligado"
  | OauthErrorCode;

export type Resultado<T> = { ok: true; data: T } | { ok: false; error: ErroDaAcao };

/** What the screen sees for a server: the hosts it can reach, but no secret. */
export interface ServidorNaTela extends AgentServer {
  hosts: string[];
  redirectUri: string;
}

function toScreenView(s: AgentServer): ServidorNaTela {
  return { ...s, hosts: serverHosts(s.endpoint, s.oauth), redirectUri: mcpCallbackUrl(s.id) };
}

async function requireAgentAdmin(agentId: string, forWrite: boolean) {
  const user = await loadAuthUser();
  if (!user) return { ok: false as const, error: "unauthenticated" as const };
  if (forWrite && supportWriteError(user.support)) return { ok: false as const, error: "forbidden_role" as const };
  const org = await resolveActiveOrg(user);
  if (!org) return { ok: false as const, error: "forbidden_tenant" as const };
  if (ROLE_RANK[org.role] < ROLE_RANK.admin) return { ok: false as const, error: "forbidden_role" as const };
  const admin = createAdminClient();
  if (!(await isModuleEnabled(admin, "mcp_por_agente"))) return { ok: false as const, error: "modulo_desligado" as const };
  if (!UUID.test(agentId)) return { ok: false as const, error: "validation_failed" as const };
  const { data: agent } = await admin
    .from("ai_agents")
    .select("id")
    .eq("organization_id", org.orgId)
    .eq("id", agentId)
    .maybeSingle();
  if (!agent) return { ok: false as const, error: "agente_inexistente" as const };
  // The admin client is not typed with `Database`: `.select()` accepts any
  // column.
  const { data: orgRow } = await admin
    .from("organizations")
    .select("display_name")
    .eq("id", org.orgId)
    .maybeSingle<Pick<Tables<"organizations">, "display_name">>();
  return {
    ok: true as const,
    user,
    orgId: org.orgId,
    orgNome: orgRow?.display_name ?? "",
    admin,
  };
}

/** Lists the agent's servers (without secrets). */
export async function listarServidoresMcpDoAgente(agentId: string): Promise<Resultado<ServidorNaTela[]>> {
  const g = await requireAgentAdmin(agentId, false);
  if (!g.ok) return g;
  const servers = await readAgentServers(g.admin, g.orgId, agentId);
  return { ok: true, data: servers.map((s) => toScreenView(withoutSecret(s))) };
}

/**
 * Discovers OAuth at the address (without saving) — "Test connection" in
 * `oauth_por_contato`.
 */
export async function descobrirOauthDoServidor(
  agentId: string,
  endpoint: string,
  serverId?: string,
): Promise<
  Resultado<{
    emissor: string;
    escopos: string[];
    temRegistroDinamico: boolean;
    temRevogacao: boolean;
    hosts: string[];
    redirectUri: string | null;
  }>
> {
  const g = await requireAgentAdmin(agentId, false);
  if (!g.ok) return g;
  try {
    checkServerEndpoint(endpoint);
  } catch {
    return { ok: false, error: "endpoint_inseguro" };
  }
  try {
    const d = await discover(endpoint);
    return {
      ok: true,
      data: {
        emissor: d.emissor,
        escopos: d.escopos_suportados,
        temRegistroDinamico: Boolean(d.registration_endpoint),
        temRevogacao: Boolean(d.revocation_endpoint),
        hosts: serverHosts(endpoint, { ...d, cliente_dinamico: false, descoberto_em: "" }),
        redirectUri: serverId && UUID.test(serverId) ? mcpCallbackUrl(serverId) : null,
      },
    };
  } catch (err) {
    return { ok: false, error: err instanceof OauthError ? err.codigo : "descoberta_falhou" };
  }
}

/**
 * Creates (without `servidorId`) or edits a server. For `oauth_por_contato`, it runs
 * discovery and — if no `client_id` was supplied and a `registration_endpoint` exists — …
 */
export async function salvarServidorMcpDoAgente(
  agentId: string,
  serverId: string | null,
  rawInput: unknown,
  newId?: string,
): Promise<Resultado<ServidorNaTela>> {
  const g = await requireAgentAdmin(agentId, true);
  if (!g.ok) return g;
  const parsed = ServerInputSchema.safeParse(rawInput);
  if (!parsed.success) return { ok: false, error: "validation_failed" };
  const input = parsed.data;
  try {
    checkServerEndpoint(input.endpoint);
  } catch {
    return { ok: false, error: "endpoint_inseguro" };
  }

  const existing = await readAgentServers(g.admin, g.orgId, agentId);
  const current = serverId ? existing.find((s) => s.id === serverId) ?? null : null;
  if (serverId && !current) return { ok: false, error: "servidor_inexistente" };
  if (!current && existing.length >= MAX_SERVERS_PER_AGENT) return { ok: false, error: "limite_de_servidores" };
  // The ID is created HERE: the callback URL is per server and is sent in the
  // dynamic registration, before the INSERT.
  const resolvedServerId = current?.id ?? (newId && UUID.test(newId) ? newId : randomUUID());

  // Stable slug: derived from the name and DOES NOT change on edit (changing it
  // would change the name the model sees and make already selected tools look different).
  let slug = current?.slug ?? nameSlug(input.nome);
  if (!current) {
    const takenSlugs = new Set(existing.map((s) => s.slug));
    for (let n = 2; takenSlugs.has(slug); n += 1) slug = `${nameSlug(input.nome).slice(0, 14)}${n}`;
  }

  const columns: Record<string, unknown> = {
    nome: input.nome,
    endpoint: input.endpoint,
    modo_autenticacao: input.modo,
    escopos_pedidos: input.modo === "oauth_por_contato" ? input.escoposPedidos : [],
    escrita_delegada: input.modo === "oauth_por_contato" && input.escritaDelegada,
    retencao_apos_encerramento_horas: input.retencaoHoras,
    ativo: input.ativo,
  };

  // Key: empty = keep the current one on edit — only `chave_estatica` mode uses it.
  if (input.modo === "chave_estatica") {
    if (input.chave !== "") Object.assign(columns, encrypt("chave", input.chave), { chave_last4: last4(input.chave) });
    else if (!current?.chave) return { ok: false, error: "validation_failed" };
  } else {
    Object.assign(columns, clearedSecretColumns("chave"), { chave_last4: null });
  }

  if (input.modo === "oauth_por_contato") {
    const hasEndpointChanged = !current || current.endpoint !== input.endpoint || !current.oauth;
    let metadata: OauthMetadata | null = hasEndpointChanged ? null : current!.oauth;
    let clientId = input.oauthClientId || (hasEndpointChanged ? "" : current?.oauthClientId ?? "");
    try {
      if (!metadata) {
        const d = await discover(input.endpoint);
        const { metodosDeAutenticacaoNoToken: tokenAuthMethods, ...rest } = d;
        metadata = {
          ...rest,
          cliente_dinamico: false,
          descoberto_em: new Date().toISOString(),
          metodos_no_token: tokenAuthMethods,
        };
      }
      if (!clientId) {
        if (!metadata.registration_endpoint) return { ok: false, error: "sem_cliente" };
        clientId = await registerClient(metadata.registration_endpoint, {
          redirectUri: mcpCallbackUrl(resolvedServerId),
          // OUTBOUND branding (white-label): the name the end customer sees on
          // the third party's consent screen is the installation or organization name.
          nomeDoCliente: `${(await outputBranding(g.orgId)).nome} — ${g.orgNome}`.trim(),
          escopos: input.escoposPedidos,
        });
        metadata = { ...metadata, cliente_dinamico: true };
      }
    } catch (err) {
      return { ok: false, error: err instanceof OauthError ? err.codigo : "descoberta_falhou" };
    }
    columns.oauth_metadados = metadata;
    columns.oauth_client_id = clientId;
    // The dynamically registered client is public: NEVER save a secret (a
    // browser-autofilled password field must not become a credential).
    if (metadata.cliente_dinamico) Object.assign(columns, clearedSecretColumns("oauth_client_secret"));
    else if (input.oauthClientSecret !== "") Object.assign(columns, encrypt("oauth_client_secret", input.oauthClientSecret));
    else if (hasEndpointChanged) Object.assign(columns, clearedSecretColumns("oauth_client_secret"));
  } else {
    Object.assign(columns, { oauth_metadados: {}, oauth_client_id: null }, clearedSecretColumns("oauth_client_secret"));
  }

  // Did the token SOURCE change (address, mode, or OAuth client)? Contact access
  // granted under the old configuration is revoked there and deleted …
  if (
    current?.modo === "oauth_por_contato" &&
    (input.modo !== "oauth_por_contato" ||
      current.endpoint !== input.endpoint ||
      (columns.oauth_client_id ?? null) !== current.oauthClientId)
  ) {
    await revokeServerAccess(g.admin, current);
  }

  const write = current
    ? g.admin.from("ai_agent_mcp_servers").update(columns).eq("organization_id", g.orgId).eq("id", current.id)
    : g.admin.from("ai_agent_mcp_servers").insert({
        ...columns,
        id: resolvedServerId,
        organization_id: g.orgId,
        agent_id: agentId,
        slug,
        created_by: g.user.id,
      });
  const { error } = await write;
  if (error) return { ok: false, error: "erro_ao_gravar" };

  const saved = (await readAgentServers(g.admin, g.orgId, agentId)).find((s) => s.id === resolvedServerId);
  if (!saved) return { ok: false, error: "erro_ao_gravar" };

  await audit({
    action: "agent.mcp_servidor_salvo",
    actorUserId: g.user.id,
    organizationId: g.orgId,
    resourceType: "ai_agent",
    resourceId: agentId,
    metadata: {
      servidor_id: saved.id,
      criado: !current,
      modo: saved.modo,
      endpoint: endpointHost(saved.endpoint),
      escrita_delegada: saved.escritaDelegada,
      cliente_dinamico: saved.oauth?.cliente_dinamico ?? false,
    },
  });
  revalidatePath(`/app/ai/agents/${agentId}`);
  return { ok: true, data: toScreenView(withoutSecret(saved)) };
}

/**
 * Removes the server. First REVOKES all its contact credentials at the third party
 * (best effort); the cascading FK deletes the rows and requests.
 */
export async function removerServidorMcpDoAgente(
  agentId: string,
  serverId: string,
): Promise<Resultado<{ revogadas: number }>> {
  const g = await requireAgentAdmin(agentId, true);
  if (!g.ok) return g;
  if (!UUID.test(serverId)) return { ok: false, error: "validation_failed" };
  const server = await readServer(g.admin, g.orgId, serverId);
  if (!server || server.agentId !== agentId) return { ok: false, error: "servidor_inexistente" };

  const revokedCount = server.modo === "oauth_por_contato" ? await revokeServerAccess(g.admin, server) : 0;
  const { error } = await g.admin
    .from("ai_agent_mcp_servers")
    .delete()
    .eq("organization_id", g.orgId)
    .eq("id", serverId);
  if (error) return { ok: false, error: "erro_ao_gravar" };

  await audit({
    action: "agent.mcp_servidor_removido",
    actorUserId: g.user.id,
    organizationId: g.orgId,
    resourceType: "ai_agent",
    resourceId: agentId,
    metadata: { servidor_id: serverId, modo: server.modo, endpoint: endpointHost(server.endpoint), credenciais_revogadas: revokedCount },
  });
  revalidatePath(`/app/ai/agents/${agentId}`);
  return { ok: true, data: { revogadas: revokedCount } };
}

/** The tools the server advertises, for the selector in the editor. */
export async function listarFerramentasDoServidorMcpDoAgente(
  agentId: string,
  serverId: string,
): Promise<Resultado<{ origem: "servidor" | "vistas_em_turnos"; ferramentas: Array<{ name: string; description?: string; somenteLeitura?: boolean }> }>> {
  const g = await requireAgentAdmin(agentId, false);
  if (!g.ok) return g;
  if (!UUID.test(serverId)) return { ok: false, error: "validation_failed" };
  const server = await readServer(g.admin, g.orgId, serverId);
  if (!server || server.agentId !== agentId) return { ok: false, error: "servidor_inexistente" };
  if (server.modo === "oauth_por_contato") {
    return { ok: true, data: { origem: "vistas_em_turnos", ferramentas: server.oauth?.ferramentas_vistas ?? [] } };
  }
  try {
    const tools = await listServerTools({
      endpoint: server.endpoint,
      chave: server.modo === "chave_estatica" ? server.chave : null,
    });
    return {
      ok: true,
      data: {
        origem: "servidor",
        ferramentas: tools.map((f) => ({
          name: f.name,
          ...(f.description ? { description: f.description } : {}),
          ...(f.somenteLeitura ? { somenteLeitura: true } : {}),
        })),
      },
    };
  } catch {
    return { ok: false, error: "rede" };
  }
}
