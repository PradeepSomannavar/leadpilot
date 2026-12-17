/**
 * Capacidades do pacote "Aprender e evoluir" — o acervo da empresa e a memoria
 * da organizacao.
 */
import { z } from "zod";

import {
  DEFAULT_SEARCH_THRESHOLD,
  searchKnowledge,
  resolveAgentKnowledgeCollection,
} from "@/lib/ai/knowledge/search";
import { isoDateInTimeZone, organizationTimeZone } from "@/lib/proposals/date-in-time-zone";
import type { McpToolDefinition } from "../types";

// buscar no acervo

const searchInputShape = {
  pergunta: z.string().trim().min(1).describe("What you want to know, in natural language."),
  quantidade: z.number().int().min(1).max(10).optional().default(5),
  /**
   * So e necessario quando quem chama NAO e um agente (ex: cliente MCP externo
   * operado por uma pessoa). Agente nenhum precisa informar: ele e o proprio.
   */
  assistente_id: z.string().uuid().optional(),
};

export const crmSearchKnowledge: McpToolDefinition<typeof searchInputShape> = {
  name: "crm_search_knowledge",
  description:
    "Semantic search in the organization's knowledge library (RAG). Returns the most relevant excerpts with each one's similarity. When nothing passes the threshold, it returns `melhor_similaridade` to tell 'there's nothing about this' apart from 'there's something close, but weak'.",
  inputSchema: searchInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    const agentId =
      input.assistente_id ?? (ctx.actor.type === "ai_agent" ? ctx.actor.id : undefined);

    if (!agentId) {
      return {
        erro: "assistente_nao_informado",
        mensagem:
          "Each assistant looks up its own library. Say which assistant should reply.",
      };
    }

    const sources = await resolveAgentKnowledgeCollection(ctx.supabase, ctx.organizationId, agentId);
    if (sources.length === 0) {
      // Nao e erro: e um estado legitimo e acionavel — o assistente ainda nao
      // tem material publicado.
      return {
        trechos: [],
        melhor_similaridade: null,
        aviso: "assistente_sem_acervo_publicado",
      };
    }

    const result = await searchKnowledge(ctx.supabase, {
      organizationId: ctx.organizationId,
      knowledgeSourceIds: sources,
      pergunta: input.pergunta,
      topK: input.quantidade,
      limiar: DEFAULT_SEARCH_THRESHOLD,
    });

    return {
      trechos: result.trechos,
      melhor_similaridade: result.melhorSimilaridade,
    };
  },
};

// listar o material do acervo

const listMaterialsInputShape = {
  apenas_ativos: z.boolean().optional().default(true),
};

export const crmListKnowledgeSources: McpToolDefinition<typeof listMaterialsInputShape> = {
  name: "crm_list_knowledge_sources",
  description:
    "Lists the materials that make up the organization's knowledge library, with indexing status and excerpt count. Useful to know whether an answer was missing because of absent material or an indexing failure.",
  inputSchema: listMaterialsInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    let q = ctx.supabase
      .from("ai_knowledge_sources")
      .select(
        "id, agent_id, name, source_type, status, last_index_status, last_index_error, last_indexed_at, chunks_count, is_active, created_at",
      )
      // Service role bypassa RLS: o filtro por organizacao e manual e
      // obrigatorio, e a fonte e o contexto autenticado, nunca a entrada.
      .eq("organization_id", ctx.organizationId)
      .order("created_at", { ascending: false });

    if (input.apenas_ativos) q = q.eq("is_active", true);

    const { data, error } = await q;
    if (error) throw new Error(`listar_materiais_falhou: ${error.message}`);

    return { materiais: data ?? [] };
  },
};

// propostas de melhoria (flywheel) — LEITURA. A IA não aprova a si mesma.

const proposalsInputShape = {
  limite: z.number().int().min(1).max(20).optional().default(10),
};

export const crmListImprovementProposals: McpToolDefinition<typeof proposalsInputShape> = {
  name: "crm_list_improvement_proposals",
  description:
    "Lists the improvement proposals the learning cycle generated, with type, target and the evidence that motivated them. READ only: approving is still a person's decision.",
  inputSchema: proposalsInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    const { data, error } = await ctx.supabase
      .from("flywheel_distiller_proposals")
      .select("id, run_id, dataset, type, target, content, evidence, proposed_at")
      .eq("organization_id", ctx.organizationId)
      .order("proposed_at", { ascending: false })
      .limit(input.limite);

    if (error) throw new Error(`listar_propostas_falhou: ${error.message}`);
    return { propostas: data ?? [] };
  },
};

// memória da organização

const readMemoryInputShape = {
  limite: z.number().int().min(1).max(50).optional().default(20),
};

export const crmGetOrgMemory: McpToolDefinition<typeof readMemoryInputShape> = {
  name: "crm_get_org_memory",
  description:
    "Reads what the company recorded about itself — policies, agreements and learnings that apply to every conversation. Use it before making up a business rule. A note with `valid_until` is the one with a deadline: outside it, it doesn't even appear here, because it has already expired (last week's schedule, a promotion that ended).",
  inputSchema: readMemoryInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    // #2369 — o prazo é decidido no fuso da ORGANIZAÇÃO (`dataIsoNoFuso`, a régua
    // de D8), e não em `new Date().toISOString()`:
    const today = isoDateInTimeZone(new Date(), await organizationTimeZone(ctx.supabase, ctx.organizationId));
    const { data, error } = await ctx.supabase
      .from("org_memory_entries")
      .select("id, title, body, source, status, created_at, updated_at, valid_until")
      .eq("organization_id", ctx.organizationId)
      .eq("status", "active")
      .or(`valid_until.is.null,valid_until.gte.${today}`)
      .order("updated_at", { ascending: false })
      .limit(input.limite);

    if (error) throw new Error(`ler_memoria_falhou: ${error.message}`);
    return { anotacoes: data ?? [] };
  },
};

const storeMemoryInputShape = {
  titulo: z.string().trim().min(3).max(200),
  corpo: z.string().trim().min(10).max(4000),
  /**
   * #2369 — último dia em que a anotação vale (`YYYY-MM-DD` no fuso da
   * organização).
   */
  valido_ate: z.string().date().optional(),
};

export const crmSaveOrgMemory: McpToolDefinition<typeof storeMemoryInputShape> = {
  name: "crm_save_org_memory",
  description:
    "Records a learning that applies to the whole operation, not to a single customer. It's created with origin 'agent' so the human can tell what the AI noted apart from what they wrote themselves. When the content has a deadline (the week's schedule, the month's promotion), send `valido_ate`; after that date it stops being read on its own.",
  inputSchema: storeMemoryInputShape,
  category: "write",
  // `ai_operator`: a rota equivalente (`ai/memory/entries` POST) exige `manager`
  // — um atendente humano não escreve política da empresa pela tela, e a IA não …
  requiresRole: "ai_operator",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {
    const { data, error } = await ctx.supabase
      .from("org_memory_entries")
      .insert({
        organization_id: ctx.organizationId,
        title: input.titulo,
        body: input.corpo,
        source: "agent",
        status: "active",
        valid_until: input.valido_ate ?? null,
      })
      .select("id, title, status, created_at, valid_until")
      .single();

    if (error) throw new Error(`gravar_memoria_falhou: ${error.message}`);
    return { anotacao: data };
  },
};
