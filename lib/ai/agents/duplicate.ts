/** Duplicação de agente — UMA implementação para os dois chamadores. */
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  MENSAGEM_PROVEDOR_DESLIGADO,
  provedorDesligadoNaInstalacao,
} from "@/lib/ai/pontos/provedores-oferecidos";
import { nomeDaCopia } from "@/lib/followup/nome-da-copia";

import { mcpAgentDraftRecords } from "./create-draft";
import { corpoLegadoComoCorpoDeCriacao } from "./legado-para-versao";
import { agentMcpCreateSchema } from "./validation";

export const DUPLICATE_AGENT_COLUMNS =
  "id, organization_id, name, description, model, system_prompt, is_active, is_default, kind, priority, published_version_id, archived_at, config, guardrails, active_kb_version_id, created_at, updated_at";

/**
 * Uma das cópias da lista de colunas de `ai_agent_versions` vigiadas por
 * `tests/unit/agent-version-columns-drift.test.ts` — antes desta extração ela …
 */
export const DUPLICATE_VERSION_COLUMNS =
  "id, organization_id, agent_id, version_number, system_prompt, provider, model, credential_id, tool_ids, trigger_config, channel_session_id, max_steps, token_budget, cost_budget_cents, history_message_window, history_token_window, handoff_keywords, handoff_tool_enabled, handoff_legal_enabled, proposal_ai_draft_enabled, cases_enabled, split_messages, split_max_chars, followup, voz_enabled, voz_quando, operator_enabled, operator_model, operator_tool_ids, status, published_at, superseded_at, created_at, created_by,pipeline_ids,knowledge_source_ids,skill_names,image_vision_enabled,provisioning_origin,inbound_debounce_ms,reply_min_interval_ms";

export type DuplicateAgentError =
  | "not_found"
  | "no_version_to_duplicate"
  | "agent_insert_failed"
  | "version_insert_failed"
  | "provedor_desligado";

export type DuplicateAgentResult =
  | {
      ok: true;
      agent: Record<string, unknown>;
      version: Record<string, unknown> | null;
      /**
       * Versão de ORIGEM que foi clonada — não a nova. Existe para o audit poder
       * responder "cópia de qual versão?", que `version` (a nova) não responde.
       */
      sourceVersionId: string | null;
    }
  | { ok: false; error: DuplicateAgentError; message?: string };

/**
 * Campos da versão que são copiados. Lista explícita (e não spread do row) porque
 * `id`, `version_number`, `status`, `published_at` e `superseded_at` NÃO podem …
 */
export function versionPayloadFrom(src: Record<string, unknown>) {
  return {
    system_prompt: src.system_prompt,
    provider: src.provider,
    model: src.model,
    credential_id: src.credential_id,
    tool_ids: src.tool_ids,
    trigger_config: src.trigger_config,
    channel_session_id: src.channel_session_id,
    max_steps: src.max_steps,
    token_budget: src.token_budget,
    cost_budget_cents: src.cost_budget_cents,
    history_message_window: src.history_message_window,
    history_token_window: src.history_token_window,
    handoff_keywords: src.handoff_keywords,
    handoff_tool_enabled: src.handoff_tool_enabled,
    // A chave por ASSUNTO JURÍDICO acompanha a cópia junto (#2156):
    handoff_legal_enabled: src.handoff_legal_enabled,
    // Ver as fotos (9108): a cópia vê o que a origem via; `?? true` é a versão de
    // antes da coluna, que via.
    image_vision_enabled: src.image_vision_enabled ?? true,
    proposal_ai_draft_enabled: src.proposal_ai_draft_enabled,
    cases_enabled: src.cases_enabled,
    // Papel Operador (spec 16). Duplicar um agente tem de duplicar o papel
    // inteiro:
    operator_enabled: src.operator_enabled,
    operator_model: src.operator_model,
    operator_tool_ids: src.operator_tool_ids,
    split_messages: src.split_messages,
    split_max_chars: src.split_max_chars,
    inbound_debounce_ms: src.inbound_debounce_ms ?? null,
    reply_min_interval_ms: src.reply_min_interval_ms ?? null,
    followup: src.followup,
    voz_enabled: src.voz_enabled,
    voz_quando: src.voz_quando,
    // ESCOPO. As duas faltavam — `pipeline_ids` desde a 0125, e o cabeçalho
    // deste arquivo já mandava ("coluna nova entra aqui E em …
    pipeline_ids: src.pipeline_ids ?? [],
    knowledge_source_ids: src.knowledge_source_ids ?? [],
    // Skills (9107): copia SEM conferir, a mesma regra dos dois escopos acima.
    skill_names: src.skill_names ?? null,
  };
}

/** Versão de origem: draft mais recente; sem draft, a published. `null` = agente sem versão. */
export async function pickSourceVersion(
  admin: SupabaseClient,
  orgId: string,
  agentId: string,
): Promise<Record<string, unknown> | null> {
  const { data: draft } = await admin
    .from("ai_agent_versions")
    .select(DUPLICATE_VERSION_COLUMNS)
    .eq("organization_id", orgId)
    .eq("agent_id", agentId)
    .eq("status", "draft")
    .order("version_number", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (draft) return draft as Record<string, unknown>;

  const { data: published } = await admin
    .from("ai_agent_versions")
    .select(DUPLICATE_VERSION_COLUMNS)
    .eq("organization_id", orgId)
    .eq("agent_id", agentId)
    .eq("status", "published")
    .limit(1)
    .maybeSingle();
  return (published as Record<string, unknown> | null) ?? null;
}

/** Teto de `ai_agents.name` — o mesmo de `agentMcpCreateSchema` (`validation.ts`). */
const TETO_NOME_DO_AGENTE = 120;

/**
 * Nome da cópia, LIVRE na organização. `ai_agents` tem `unique
 * (organization_id, name)`:
 */
export function nomeLivreDoAgente(original: string, ocupados: Iterable<string>): string {
  return nomeDaCopia(original, ocupados, { teto: TETO_NOME_DO_AGENTE, raizVazia: "Agent" });
}

/**
 * `ai_agents.model` da cópia: `provedor/modelo` da versão copiada quando ela
 * diz os dois; sem isso, o cadastro da origem (o comportamento de antes).
 */
export function modeloDoCadastroDaCopia(
  srcAgent: Record<string, unknown>,
  srcVersion: Record<string, unknown> | null,
): unknown {
  const provedor = typeof srcVersion?.provider === "string" ? srcVersion.provider.trim() : "";
  const modelo = typeof srcVersion?.model === "string" ? srcVersion.model.trim() : "";
  if (provedor && modelo) return `${provedor}/${modelo}`;
  return srcAgent.model;
}

/** O 23505 do índice de nome — e só dele: outra violação única não é corrida de nome. */
function ehNomeRepetido(erro: { code?: string; message?: string } | null): boolean {
  return erro?.code === "23505" && (erro.message ?? "").includes("ai_agents_name_unique");
}

export async function duplicateAgentWithVersion(
  admin: SupabaseClient,
  input: { orgId: string; agentId: string; actorUserId: string; requireVersion: boolean },
): Promise<DuplicateAgentResult> {
  const { orgId, agentId, actorUserId, requireVersion } = input;

  const { data: srcAgent } = await admin
    .from("ai_agents")
    .select(DUPLICATE_AGENT_COLUMNS)
    .eq("id", agentId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!srcAgent) return { ok: false, error: "not_found" };

  const src = srcAgent as Record<string, unknown>;
  const isMcp = src.kind === "mcp_agent";

  // A escolha da versão é por VERSÃO, não por `kind` (#1357): um `rag_bot` que
  // já passou pela recuperação legada TEM versão e ela é a fonte da cópia.
  const srcVersion = await pickSourceVersion(admin, orgId, agentId);

  // Origem legada SEM versão nenhuma: era o único caso que copiava a CASCA —
  // `kind: src.kind ?? "rag_bot"`, `is_active:
  const origemLegadaSemVersao = !isMcp && !srcVersion;

  // A rota da API trata "mcp_agent sem versão" como conflito: a verdade de um
  // mcp_agent vive nas versões, e uma sem nenhuma é estado quebrado — não tem …
  if (!srcVersion && !origemLegadaSemVersao && requireVersion) {
    return { ok: false, error: "no_version_to_duplicate" };
  }

  // Nomes já usados NESTA organização: o índice é `unique (organization_id,
  // name)`, então outra organização com o mesmo nome não concorre.
  const nomeLivre = async (tambemOcupados: string[] = []): Promise<string> => {
    const { data: nomesOcupados } = await admin
      .from("ai_agents")
      .select("name")
      .eq("organization_id", orgId);
    return nomeLivreDoAgente(String(src.name), [
      ...(nomesOcupados ?? []).map((linha) => String((linha as { name: unknown }).name)),
      ...tambemOcupados,
    ]);
  };
  let nome = await nomeLivre();

  // Para a origem legada a RECEITA é a da criação canônica (`mcpAgentDraftRecords`),
  // não uma reimplementação:
  const corpoLegado = origemLegadaSemVersao
    ? agentMcpCreateSchema.safeParse(
        corpoLegadoComoCorpoDeCriacao({
          system_prompt: (src.system_prompt as string | null) ?? null,
          model: (src.model as string | null) ?? null,
          name: nome,
          description: (src.description as string | null) ?? null,
          priority: (src.priority as number | null) ?? 0,
        }),
      )
    : null;
  if (corpoLegado && !corpoLegado.success) {
    return { ok: false, error: "agent_insert_failed", message: corpoLegado.error.message };
  }
  const receitaLegada = corpoLegado
    ? mcpAgentDraftRecords({ orgId, userId: actorUserId }, corpoLegado.data)
    : null;

  // A cópia GRAVA o provedor da origem, e gravar passa pela mesma régua do
  // editor (#2458):
  if (await provedorDesligadoNaInstalacao(admin, srcVersion?.provider as string | undefined)) {
    return { ok: false, error: "provedor_desligado", message: MENSAGEM_PROVEDOR_DESLIGADO };
  }

  // Duas duplicações SIMULTÂNEAS leem a mesma lista e escolhem o mesmo nome:
  // a perdedora bate no índice.
  const inserirAgente = (nomeTentado: string) =>
    admin
      .from("ai_agents")
      .insert({
        organization_id: orgId,
        // O nome é o da TENTATIVA, não `receitaLegada.agent.name`: depois de uma
        // colisão o nome livre muda, e a receita guardou o da primeira leitura.
        name: nomeTentado,
        description: receitaLegada ? receitaLegada.agent.description : src.description,
        // O modelo do cadastro sai da VERSÃO copiada, na mesma forma da criação
        // (`create-draft.ts`: `provedor/modelo`).
        model: receitaLegada ? receitaLegada.agent.model : modeloDoCadastroDaCopia(src, srcVersion),
        system_prompt: receitaLegada ? receitaLegada.agent.system_prompt : src.system_prompt,
        // A origem legada SEM versão vira `mcp_agent` junto com a v1 que a
        // acompanha (#1357):
        kind: receitaLegada ? "mcp_agent" : (src.kind ?? "rag_bot"),
        priority: src.priority ?? 0,
        // Cópia nasce fora do ar: sem published_version_id, nenhum runtime a enxerga.
        // Para a origem legada vale o mesmo — a v1 nasce como DRAFT, não publicada.
        is_active: isMcp ? true : false,
        is_default: false,
        config: src.config ?? {},
        guardrails: src.guardrails ?? null,
        active_kb_version_id: src.active_kb_version_id,
        created_by: actorUserId,
      })
      .select(DUPLICATE_AGENT_COLUMNS)
      .single();

  let { data: newAgent, error: agentErr } = await inserirAgente(nome);
  // ponytail: 3 tentativas cobrem o clique duplo; corrida maior vira o 500 de antes.
  for (let tentativa = 1; tentativa < 3 && ehNomeRepetido(agentErr); tentativa++) {
    nome = await nomeLivre([nome]);
    ({ data: newAgent, error: agentErr } = await inserirAgente(nome));
  }

  if (agentErr || !newAgent) {
    return { ok: false, error: "agent_insert_failed", message: agentErr?.message };
  }

  // Origem legada: a v1 nasce da RECEITA da criação canônica. Origem com versão:
  // a v1 é a cópia da versão de origem (draft mais recente;
  const origemDaVersao: Record<string, unknown> = receitaLegada
    ? (receitaLegada.version as Record<string, unknown>)
    : (srcVersion as Record<string, unknown>);

  const { data: newVersion, error: versionErr } = await admin
    .from("ai_agent_versions")
    .insert({
      ...versionPayloadFrom(origemDaVersao),
      organization_id: orgId,
      agent_id: (newAgent as { id: string }).id,
      version_number: 1,
      status: "draft",
      created_by: actorUserId,
    })
    .select(DUPLICATE_VERSION_COLUMNS)
    .single();

  if (versionErr || !newVersion) {
    // Sem a versão, a cópia é a casca que este módulo existe para não produzir.
    await admin
      .from("ai_agents")
      .update({ archived_at: new Date().toISOString() })
      .eq("id", (newAgent as { id: string }).id);
    return { ok: false, error: "version_insert_failed", message: versionErr?.message };
  }

  return {
    ok: true,
    agent: newAgent as Record<string, unknown>,
    version: newVersion as Record<string, unknown>,
    sourceVersionId: srcVersion ? (srcVersion as { id: string }).id : null,
  };
}
