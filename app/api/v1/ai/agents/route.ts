import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET  /api/v1/ai/agents  — list agents for the active organization (manager+).
 * Includes kind, priority, published_version_id, paused_at, operation_mode, operation_revision, archived_at …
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
 * The organization's `settings.llm` — the provider and model used by the product
 * when no one has chosen another.
 */
async function readOrganizationLlm(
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
  } catch (error) {
    logger.warn("[ai/agents] falha ao ler o provedor da organização", {
      organization_id: organizationId,
      motivo: error instanceof Error ? error.name : typeof error,
    });
    return null;
  }
}

const AGENT_COLUMNS =
  "id, organization_id, name, description, model, system_prompt, is_active, is_default, kind, priority, published_version_id, paused_at, operation_mode, operation_revision, archived_at, config, guardrails, active_kb_version_id, created_at, updated_at";

/** The same columns PLUS the published-version join — only for LISTING. */
const AGENT_COLUMNS_WITH_VERSION =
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
    .select(AGENT_COLUMNS_WITH_VERSION)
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
  const t = (text: string) => traduzir(text, authz.idioma ?? "en");
  const { organizationId, actor } = authz;

  const writeLimit = await tetoDeEscritaDoToken(authz, "ai_agents", requestId);
  if (writeLimit) return writeLimit;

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

  // Two body formats, ONE write path (issue #1357).
  let bodyValue: unknown = rawBody;
  let isLegacyBody = false;
  if (!wantsMcp) {
    const legacyParsed = agentCreateSchema.safeParse(rawBody);
    if (!legacyParsed.success) {
      return fail("validation_failed", t("Invalid fields."), 422, {
        requestId,
        details: legacyParsed.error.flatten(),
      });
    }
    // ═══ THIS AGENT'S PROVIDER/MODEL PAIR — issue #2377 ═══
    const providerModelPair = await resolverParEfetivo({
      modeloInformado: legacyParsed.data.model,
      llmDaOrganizacao: await readOrganizationLlm(admin, organizationId),
      lerModeloDoCatalogo: async (provider) => {
        const escolha = await escolherModeloNoCatalogo(admin, provider);
        return escolha !== null && escolha.escolhido ? escolha.modelId : null;
      },
    });
    // Structured resolution log: provider, model, purpose, and configuration
    // source — never a key, prompt, phone number, or conversation content.
    logarResolucaoDeModelo(logger, {
      organization_id: organizationId,
      purpose: "agent_turn",
      provider: providerModelPair.provider,
      model: providerModelPair.model,
      origem: providerModelPair.ok ? providerModelPair.origem : "sem_par_sustentavel",
      ...(providerModelPair.ok ? {} : { motivo: providerModelPair.motivo }),
    });
    if (!providerModelPair.ok) {
      // The rejection message is LITERAL — a runtime-built key does not belong
      // in any dictionary, and `t()` with a template is rejected by …
      return fail(
        "validation_failed",
        `${t("We couldn't set this agent's provider and model.")} ${providerModelPair.motivo}. Nothing was created.`,
        422,
        { requestId },
      );
    }
    bodyValue = corpoLegadoComoCorpoDeCriacao({
      ...legacyParsed.data,
      // Keep the pair INTACT (`provider/model`): the legacy bridge splits at
      // the first slash, so a model from another provider no longer falls into …
      model: `${providerModelPair.provider}/${providerModelPair.model}`,
    });
    isLegacyBody = true;
  }
  const parsed = agentMcpCreateSchema.safeParse(bodyValue);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid fields."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }
  const input = parsed.data;

  // Validate scope before the first write; a rejected form leaves no orphan.
  const scopeResult = await validarEscopoDaVersao(admin, organizationId, input.version);
  if (!scopeResult.ok)
    return fail(codigoDoEscopo(scopeResult), mensagemDoEscopo(scopeResult), 422, { requestId });
  const records = mcpAgentDraftRecords({ orgId: organizationId, userId: authUserId ?? "" }, input);
  const { data: agentRow, error: agentError } = await admin
    .from("ai_agents")
    .insert({ ...records.agent, created_by: authUserId })
    .select(AGENT_COLUMNS)
    .single();
  if (agentError || !agentRow) {
    // Duplicate name in the organization (#3952): the `ai_agents_name_unique` index is
    // `(organization_id, name)`, and its `23505` used to return 500.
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
      // Where the body came from. Both cases still create an mcp_agent — this
      // label shows who still sends the 2026-04 format.
      formato: isLegacyBody ? "legado" : "version",
    },
  });

  // Each format keeps its response contract: the legacy body requested the
  // agent ROW and still receives it (now with `kind = "mcp_agent"`;
  return ok(isLegacyBody ? (agentRow as unknown) : { agent: agentRow, version: versionRow }, {
    status: 201,
    requestId,
  });
}
