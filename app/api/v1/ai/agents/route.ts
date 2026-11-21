import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET  /api/v1/ai/agents  — list agents da org ativa (manager+).
 * Inclui kind, priority, published_version_id, paused_at, operation_mode, operation_revision, archived_at …
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { resolveAuthDual, tetoDeEscritaDoToken } from "@/lib/api/auth-dual";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { mcpAgentDraftRecords } from "@/lib/ai/agents/create-draft";
import {
  CODIGO_NOME_DE_AGENTE_EM_USO,
  NOME_DE_AGENTE_EM_USO,
  ehNomeDeAgenteRepetido,
} from "@/lib/ai/agents/nome-repetido";
import { codigoDoEscopo, mensagemDoEscopo, validarEscopoDaVersao } from "@/lib/ai/agents/escopo";
import { agentCreateSchema } from "@/lib/ai/guardrails-schema";
import { corpoLegadoComoCorpoDeCriacao } from "@/lib/ai/agents/legado-para-versao";
import { escolherModeloNoCatalogo } from "@/lib/ai/agents/escolher-modelo";
import { agentMcpCreateSchema } from "@/lib/ai/agents/validation";
import {
  logarResolucaoDeModelo,
  resolverParEfetivo,
  type LlmDaOrganizacao,
} from "@/lib/ai/par-provedor-modelo";
import { logger } from "@/lib/logger";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

/**
 * O `settings.llm` da organização — o provedor e o modelo que o produto usa
 * quando ninguém escolheu outro.
 */
async function lerLlmDaOrganizacao(
  admin: ReturnType<typeof createAdminClient>,
  organizationId: string,
): Promise<LlmDaOrganizacao | null> {
  try {
    const { data, error } = await admin
      .from("organizations")
      .select("settings")
      .eq("id", organizationId)
      .maybeSingle();
    if (error) {
      logger.warn("[ai/agents] não consegui ler o provedor da organização", {
        organization_id: organizationId,
        motivo: error.message,
      });
      return null;
    }
    return ((data?.settings as { llm?: LlmDaOrganizacao } | null)?.llm ?? null) as
      | LlmDaOrganizacao
      | null;
  } catch (erro) {
    logger.warn("[ai/agents] falha ao ler o provedor da organização", {
      organization_id: organizationId,
      motivo: erro instanceof Error ? erro.name : typeof erro,
    });
    return null;
  }
}

const AGENT_COLUMNS =
  "id, organization_id, name, description, model, system_prompt, is_active, is_default, kind, priority, published_version_id, paused_at, operation_mode, operation_revision, archived_at, config, guardrails, active_kb_version_id, created_at, updated_at";

/** As mesmas colunas MAIS o join da versão publicada — só para a LISTAGEM. */
const AGENT_COLUMNS_COM_VERSAO =
  AGENT_COLUMNS +
  ", versao_publicada:ai_agent_versions!ai_agents_published_version_id_fkey(provider, model)";

const VERSION_COLUMNS =
  "id, organization_id, agent_id, version_number, system_prompt, provider, model, credential_id, tool_ids, trigger_config, channel_session_id, max_steps, token_budget, cost_budget_cents, history_message_window, history_token_window, handoff_keywords, handoff_tool_enabled, handoff_legal_enabled, proposal_ai_draft_enabled, cases_enabled, split_messages, split_max_chars, followup, voz_enabled, voz_quando, operator_enabled, operator_model, operator_tool_ids, status, published_at, superseded_at, created_at, created_by,pipeline_ids,knowledge_source_ids,skill_names,image_vision_enabled,provisioning_origin,inbound_debounce_ms,reply_min_interval_ms";

// GET — list

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  const authz = await resolveAuthDual(req, {
    requestId,
    resource: "ai_agents",
    role: "manager",
    scope: "mcp:read",
  });
  if (!authz.ok) return authz.response;
  const { organizationId, supabase } = authz;

  const includeArchived = req.nextUrl.searchParams.get("include_archived") === "true";

  let query = supabase
    .from("ai_agents")
    .select(AGENT_COLUMNS_COM_VERSAO)
    .eq("organization_id", organizationId);

  if (!includeArchived) {
    query = query.is("archived_at", null);
  }

  const { data, error } = await query.order("created_at", { ascending: false });
  if (error) return fail("internal_error", "Error listing agents.", 500, { requestId });

  return ok(data ?? [], { requestId });
}

// POST — create

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();

  const authz = await resolveAuthDual(req, {
    requestId,
    resource: "ai_agents",
    role: "admin",
    scope: "mcp:write",
  });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.idioma ?? "en");
  const { organizationId, actor } = authz;

  const teto = await tetoDeEscritaDoToken(authz, "ai_agents", requestId);
  if (teto) return teto;

  const authUserId = actor.type === "user" ? actor.id : null;

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return fail("invalid_request", t("Invalid JSON body."), 400, { requestId });
  }

  const wantsMcp =
    typeof rawBody === "object" &&
    rawBody !== null &&
    ("version" in rawBody || (rawBody as { kind?: unknown }).kind === "mcp_agent");

  const admin = createAdminClient();

  // Dois formatos de corpo, UM caminho de escrita (issue #1357).
  let corpo: unknown = rawBody;
  let veioDoCorpoLegado = false;
  if (!wantsMcp) {
    const parseLegado = agentCreateSchema.safeParse(rawBody);
    if (!parseLegado.success) {
      return fail("validation_failed", t("Invalid fields."), 422, {
        requestId,
        details: parseLegado.error.flatten(),
      });
    }
    // ═══ O PAR (PROVEDOR, MODELO) DESTE AGENTE — issue #2377 ═══
    const par = await resolverParEfetivo({
      modeloInformado: parseLegado.data.model,
      llmDaOrganizacao: await lerLlmDaOrganizacao(admin, organizationId),
      lerModeloDoCatalogo: async (provider) => {
        const escolha = await escolherModeloNoCatalogo(admin, provider);
        return escolha !== null && escolha.escolhido ? escolha.modelId : null;
      },
    });
    // O log estruturado da resolução: provedor, modelo, propósito e origem da
    // configuração — nunca chave, prompt, telefone ou conteúdo de conversa.
    logarResolucaoDeModelo(logger, {
      organization_id: organizationId,
      purpose: "agent_turn",
      provider: par.provider,
      model: par.model,
      origem: par.ok ? par.origem : "sem_par_sustentavel",
      ...(par.ok ? {} : { motivo: par.motivo }),
    });
    if (!par.ok) {
      // A frase da recusa é LITERAL — chave montada em runtime não entra em
      // dicionário nenhum e o `t()` com template é reprovado por …
      return fail(
        "validation_failed",
        `${t("We couldn't set this agent's provider and model.")} ${par.motivo}. Nothing was created.`,
        422,
        { requestId },
      );
    }
    corpo = corpoLegadoComoCorpoDeCriacao({
      ...parseLegado.data,
      // O par vai INTEIRO (`provedor/modelo`): a ponte do legado reparte na
      // primeira barra, então um modelo de outro provedor deixa de cair no …
      model: `${par.provider}/${par.model}`,
    });
    veioDoCorpoLegado = true;
  }
  const parsed = agentMcpCreateSchema.safeParse(corpo);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid fields."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }
  const input = parsed.data;

  // Validate scope before the first write; a rejected form leaves no orphan.
  const escopo = await validarEscopoDaVersao(admin, organizationId, input.version);
  if (!escopo.ok) return fail(codigoDoEscopo(escopo), mensagemDoEscopo(escopo), 422, { requestId });
  const records = mcpAgentDraftRecords({ orgId: organizationId, userId: authUserId ?? "" }, input);
  const { data: agentRow, error: agentError } = await admin
    .from("ai_agents")
    .insert({ ...records.agent, created_by: authUserId })
    .select(AGENT_COLUMNS)
    .single();
  if (agentError || !agentRow) {
    // Nome repetido na organização (#3952): o índice `ai_agents_name_unique` é
    // `(organization_id, name)` e o `23505` dele era 500.
    if (ehNomeDeAgenteRepetido(agentError)) {
      return fail(CODIGO_NOME_DE_AGENTE_EM_USO, t(NOME_DE_AGENTE_EM_USO), 409, { requestId });
    }
    return fail("internal_error", "Error creating agent.", 500, { requestId });
  }
  const { data: versionRow, error: versionError } = await admin
    .from("ai_agent_versions")
    .insert({ ...records.version, created_by: authUserId })
    .select(VERSION_COLUMNS)
    .single();
  if (versionError || !versionRow) {
    await admin
      .from("ai_agents")
      .update({ archived_at: new Date().toISOString() })
      .eq("organization_id", organizationId)
      .eq("id", agentRow.id);
    return fail("internal_error", t("Error creating initial version."), 500, { requestId });
  }

  void audit({
    action: "ai_agent.created",
    actorUserId: authUserId,
    actorApiTokenId: authz.apiTokenId ?? null,
    organizationId,
    resourceType: "ai_agent",
    resourceId: agentRow.id,
    requestId,
    metadata: {
      kind: "mcp_agent",
      first_version_id: versionRow.id,
      priority: input.priority,
      // De onde veio o corpo. Continua sendo uma criação de mcp_agent nos DOIS
      // casos — o rótulo é para saber quem ainda manda o formato de 2026-04.
      formato: veioDoCorpoLegado ? "legado" : "version",
    },
  });

  // O contrato de resposta de cada formato se mantém: o corpo legado pedia a
  // LINHA do agente e continua recebendo-a (agora com `kind = "mcp_agent"`;
  return ok(veioDoCorpoLegado ? (agentRow as unknown) : { agent: agentRow, version: versionRow }, {
    status: 201,
    requestId,
  });
}

