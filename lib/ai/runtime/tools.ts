/** In-process MCP-tool bridge for the agent runtime (S-13.08). */
import { tool, type Tool } from "ai";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";

import { auditMcpToolCall } from "@/lib/mcp/audit";
import { McpAuthError, ensureRole, ensureScope } from "@/lib/mcp/auth";
import type { McpAuthResult } from "@/lib/mcp/auth";
import { recusaDaChamada, rotuloDaRecusa } from "@/lib/mcp/desfecho-da-chamada";
import { logger } from "@/lib/logger";
import { allTools, getToolByName } from "@/lib/mcp/tools";
import {
  definirFerramentasDoServidorDoAgente,
  definirFerramentasRemotas,
  ferramentaDeSolicitarAcesso,
} from "@/lib/mcp/tools/externo";
import type { ServidorMcpExternoMontado } from "@/lib/mcp/servidor-externo/carregar";
import type { ServidorDoAgenteNoTurno } from "@/lib/mcp/servidor-externo/do-agente/carregar";
import { escolhasDoServidor, escolhasRemotas } from "@/lib/mcp/servidor-externo/ids";
import { marcarLeituraRemota } from "@/lib/mcp/servidor-externo/leitura-remota";
import { resumirArgumentosDaEscrita } from "@/lib/mcp/servidor-externo/auditoria-da-escrita";
import { recusaDaEscritaNaoLiberada } from "@/lib/mcp/servidor-externo/escrita-liberada";
import { catalogEntry, deCapacidadeDesligada, deModuloDesligado } from "@/lib/mcp/tools/catalog";
import type { CapacidadeDaOrganizacao } from "@/lib/organizacao/capacidades";
import type { ModuloOpcional } from "@/lib/instalacao/modulos";
import { higienizarUuidsDeAterro } from "@/lib/mcp/uuid-de-aterro";
import { recusaDeCapacidadeParaOModelo } from "@/lib/mcp/recusa-para-o-modelo";
import { tamanhoDoResultado } from "@/lib/mcp/resultado-bytes";
import type { McpContext, McpToolDefinition } from "@/lib/mcp/types";
import { resolveActiveLeadForContact, type LeadCandidate } from "@/lib/leads/active-lead";
import { podeChamarFerramenta, recusaParaOModelo } from "@/lib/leads/escopo-de-funil";
import { escritaCabeNoTurno } from "./escopo-das-escritas";
import type { DesfechoDaEscrita, EfeitoDasEscrituras } from "./efeito-das-escritas";
import { ESCRITAS_DE_AGENDAMENTO } from "./recibos-de-agendamento";
import {
  chaveDaEscritaDoNegocio,
  criarFilaDeEscritasDoNegocio,
  EscritaDoNegocioSemDesfechoError,
  PRAZO_ESCRITA_NEGOCIO_MS,
} from "./escritas-do-negocio";
import { guardServiceEffect } from "@/lib/atendimento/fronteira-server";

export interface RuntimeHandoffSignal {
  triggered: boolean;
  reason?: string;
  urgency?: string;
}

export interface PickToolsInput {
  supabase: SupabaseClient;
  ctx: McpContext;
  auth: McpAuthResult;
  toolIds: string[];
  handoffToolEnabled: boolean;
  proposalAiDraftEnabled?: boolean;

  pipelineIds?: readonly string[];

  modulosLigados?: readonly ModuloOpcional[];

  capacidadesLigadas?: readonly CapacidadeDaOrganizacao[];
  /** Mutable signal — runtime checks after each step. */
  handoffSignal: RuntimeHandoffSignal;

  contatoDoTurno?: string;

  servidorMcpExterno?: ServidorMcpExternoMontado;

  servidoresDoAgente?: readonly ServidorDoAgenteNoTurno[];

  leiturasRemotas?: Set<string>;

  remotasSoLeitura?: boolean;

  efeitos?: EfeitoDasEscrituras;
}


export async function leadIdDoContatoDoTurno(
  supabase: SupabaseClient,
  organizationId: string,
  turnContact: string | undefined,
  leadId: unknown,
): Promise<string | null> {
  if (!turnContact || leadId !== turnContact) return null;
  const { data, error } = await supabase
    .from("crm_leads")
    .select("id, organization_id, pipeline_id, status, last_activity_at, created_at")
    .eq("organization_id", organizationId)
    .eq("contact_id", turnContact);
  if (error) return null;
  const candidateItems = (data ?? []) as LeadCandidate[];
  if (candidateItems.filter((l) => l.status === "open").length !== 1) return null;
  const r = resolveActiveLeadForContact(candidateItems);
  return r.routed ? r.leadId : null;
}


export async function negocioDaEscritaDoTurno(
  supabase: SupabaseClient,
  organizationId: string,
  turnContact: string,
  leadId: string,
): Promise<
  | { ok: true; leadId: string; trocado: boolean }
  | { ok: false; motivo: "indisponivel" | "sem_negocio" | "negocio_ambiguo"; mensagem: string }
> {
  const { data, error } = await supabase
    .from("crm_leads")
    .select("id, status")
    .eq("organization_id", organizationId)
    .eq("contact_id", turnContact);
  if (error) {


    return {
      ok: false,
      motivo: "indisponivel",
      mensagem: "couldn't check this conversation's deal right now; try again.",
    };
  }
  const deals = (data ?? []) as Array<{ id: string; status: string }>;
  if (deals.some((n) => n.id === leadId)) return { ok: true, leadId, trocado: false };
  const openItems = deals.filter((n) => n.status === "open");
  if (openItems.length === 1) return { ok: true, leadId: openItems[0]!.id, trocado: true };
  if (openItems.length === 0) {
    return {
      ok: false,
      motivo: "sem_negocio",
      mensagem: "this person doesn't have an open deal yet — carry on the conversation normally.",
    };
  }
  return {
    ok: false,
    motivo: "negocio_ambiguo",
    mensagem:
      "this person has more than one open deal and the id sent isn't any of them — carry on the conversation and let someone from the team record it.",
  };
}

const HANDOFF_TOOL_NAME = "crm_request_human_handoff";
const DRAFT_PROPOSAL_TOOL_NAME = "crm_draft_proposal";
const PREPARE_PROPOSAL_TOOL_NAME = "crm_preparar_proposta";

export function shapeToZodObject(shape: Record<string, z.ZodTypeAny>): z.ZodTypeAny {
  // The MCP tool inputSchema is a Zod *raw shape* (object of zod types).
  if (Object.keys(shape).length === 0) return z.record(z.string(), z.unknown());
  return z.object(shape);
}

function wrapMcpTool(
  def: McpToolDefinition,
  input: PickToolsInput,
  executeWrite: ReturnType<typeof criarFilaDeEscritasDoNegocio>,
): Tool {
  const inputSchema = shapeToZodObject(def.inputSchema as Record<string, z.ZodTypeAny>);



  const anotarEfeito = (desfecho: DesfechoDaEscrita): void => {
    if (def.category === "read") return;
    input.efeitos?.registrar(def.name, desfecho);
  };


  const remoteWrite = def.remotoExterno !== undefined && def.category !== "read";

  return tool({
    description: def.description,
    inputSchema,
    execute: async (args: unknown) => {
      const startedAt = Date.now();
      const calendarGeneration = ESCRITAS_DE_AGENDAMENTO.has(def.name)
        ? input.efeitos?.iniciarAgendamento() : undefined;


      const sanitization = higienizarUuidsDeAterro(
        def.inputSchema as Record<string, z.ZodTypeAny>,
        (args ?? {}) as Record<string, unknown>,
      );
      const argsRecord = sanitization.limpos;
      if ("lead_id" in argsRecord) {
        const translated = await leadIdDoContatoDoTurno(
          input.supabase,
          input.ctx.organizationId,
          input.contatoDoTurno,
          argsRecord.lead_id,
        );
        if (translated) {
          logger.info("lead_id era o contato do turno — traduzido para o negócio aberto", {
            tool: def.name,
          });
          argsRecord.lead_id = translated;
        }
      }
      // O que vai ao audit não é necessariamente o que vai ao handler: a tool
      // pode declarar como tirar PII dos args (ex.: valores de filtro).
      const argsAudit = def.redigirParaAuditoria
        ? def.redigirParaAuditoria(argsRecord)
        : def.remotoExterno && def.category !== "read"
          ? resumirArgumentosDaEscrita(argsRecord)
          : argsRecord;


      const externalOutcome = (desfecho: "ok" | "negado" | "erro_externo") =>
        def.remotoExterno === undefined ? {} : { desfecho, conexao: def.remotoExterno.conexao };
      if (sanitization.descartados.length > 0) {


        logger.info("uuid de aterro descartado do payload da tool", {
          tool: def.name,
          campos: sanitization.descartados.join(","),
        });
      }
      try {
        ensureScope(input.auth.scopes, def.requiresScope);
        ensureRole(input.auth.role, def.requiresRole);



        if (
          input.contatoDoTurno &&
          remoteWrite &&
          def.escritaDelegadaAoContato !== true &&
          def.remotoExterno?.escritaLiberada !== true
        ) {
          void auditMcpToolCall({
            ctx: input.ctx,
            toolName: def.name,
            args: argsAudit,
            durationMs: Date.now() - startedAt,
            success: false,
            errorMessage: `contato_da_conversa:escrita_nao_liberada`,
            motivo: "escrita_nao_liberada",
            ...externalOutcome("negado"),
          });
          anotarEfeito("falhou");
          return recusaDaEscritaNaoLiberada(def.name, def.remotoExterno?.conexao ?? "desconhecida");
        }



        if (
          input.contatoDoTurno &&
          def.category !== "read" &&
          def.escritaDelegadaAoContato !== true &&
          def.remotoExterno === undefined
        ) {
          const scope = await escritaCabeNoTurno(
            input.supabase,
            input.ctx.organizationId,
            input.contatoDoTurno,
            def.name,
            argsRecord,
          );
          if (!scope.permitido) {
            void auditMcpToolCall({
              ctx: input.ctx,
              toolName: def.name,
              args: argsAudit,
              durationMs: Date.now() - startedAt,
              success: false,
              errorMessage: `contato_da_conversa:${scope.motivo}`,
            });
            anotarEfeito("falhou");
            return scope;
          }
        }



        if (
          input.contatoDoTurno &&
          def.category !== "read" &&


          def.remotoExterno === undefined &&
          typeof argsRecord.lead_id === "string"
        ) {
          const target = await negocioDaEscritaDoTurno(
            input.supabase,
            input.ctx.organizationId,
            input.contatoDoTurno,
            argsRecord.lead_id,
          );
          if (!target.ok) {
            void auditMcpToolCall({
              ctx: input.ctx,
              toolName: def.name,
              args: argsAudit,
              durationMs: Date.now() - startedAt,
              success: false,
              errorMessage: `negocio_da_conversa:${target.motivo}`,
            });
            anotarEfeito("falhou");
            return { permitido: false, motivo: target.motivo, mensagem: target.mensagem };
          }
          if (target.trocado) {


            logger.info("lead_id fora do contato do turno — trocado pelo negócio aberto dele", {
              tool: def.name,
            });
            argsRecord.lead_id = target.leadId;
          }
        }



        const verdict = await podeChamarFerramenta({
          ferramenta: def.name,
          argumentos: argsRecord,
          escopo: input.pipelineIds,


          ehEscrita:
            def.category === "write" &&
            def.escritaDelegadaAoContato !== true &&
            def.remotoExterno === undefined,
          resolvePipelineDoLead: async (leadId) => {
            const { data, error } = await input.supabase
              .from("crm_leads")
              .select("pipeline_id")
              .eq("organization_id", input.ctx.organizationId)
              .eq("id", leadId)
              .maybeSingle();


            if (error) throw new Error(error.message);
            return (data as { pipeline_id: string } | null)?.pipeline_id ?? null;
          },

          resolveLeadDoContato: async (contactId) => {
            const { data, error } = await input.supabase
              .from("crm_leads")
              .select("id, organization_id, pipeline_id, status, last_activity_at, created_at")
              .eq("organization_id", input.ctx.organizationId)
              .eq("contact_id", contactId);


            if (error) throw new Error(error.message);

            const r = resolveActiveLeadForContact((data ?? []) as LeadCandidate[]);
            if (r.routed) return { tipo: "lead" as const, leadId: r.leadId };
            return r.reason === "ambiguous_open_leads"
              ? { tipo: "ambiguo" as const, quantos: r.candidateIds.length }
              : { tipo: "sem_lead" as const };
          },
        });

        if (!verdict.permitido) {
          const explanation = recusaParaOModelo(verdict) ?? "action not allowed.";
          void auditMcpToolCall({
            ctx: input.ctx,
            toolName: def.name,
            args: argsAudit,
            durationMs: Date.now() - startedAt,
            success: false,
            errorMessage: `escopo_de_funil:${verdict.motivo}`,
          });


          anotarEfeito("falhou");
          return { permitido: false, motivo: verdict.motivo, mensagem: explanation };
        }



        const result = await executeWrite(
          chaveDaEscritaDoNegocio(input.ctx.organizationId, def, argsRecord),
          async () => {
            // O comando pode ter sido perdido enquanto esta escrita esperava na fila.
            // A guarda anterior à chamada não autoriza começar um handler depois disso.
            if (def.category === "write") await guardServiceEffect();
            return def.handler(
              argsRecord as never,
              input.contatoDoTurno ? { ...input.ctx, contatoDoTurno: input.contatoDoTurno } : input.ctx,
            );
          },
        );

        // Capture handoff signal so the runtime can short-circuit the loop.
        if (def.name === HANDOFF_TOOL_NAME) {
          input.handoffSignal.triggered = true;
          input.handoffSignal.reason = String(argsRecord.reason ?? "requested_human");
          input.handoffSignal.urgency = String(argsRecord.urgency ?? "normal");
        }


        const motivoDoVazio = def.motivoDoVazio?.(result) ?? null;


        const searchTerm = def.termoBuscado?.(argsRecord as never) ?? null;


        const refusal = recusaDaChamada(result);
        if (refusal !== null) {
          void auditMcpToolCall({
            ctx: input.ctx,
            toolName: def.name,
            args: argsAudit,
            durationMs: Date.now() - startedAt,
            success: false,
            errorMessage: rotuloDaRecusa(refusal),
            desfecho: "recusa",
            ...(refusal.codigo === null ? {} : { motivo: refusal.codigo }),
          });
          anotarEfeito("falhou");
          return result;
        }

        void auditMcpToolCall({
          ctx: input.ctx,
          toolName: def.name,
          args: argsAudit,
          durationMs: Date.now() - startedAt,
          success: motivoDoVazio === null,
          resultBytes: tamanhoDoResultado(result),
          ...(motivoDoVazio === null
            ? externalOutcome("ok")
            : { desfecho: "sem_resultado" as const, motivo: motivoDoVazio }),
          ...(searchTerm === null ? {} : { termo: searchTerm }),
        });

        anotarEfeito(motivoDoVazio === null ? "produziu_efeito" : "falhou");
        if (calendarGeneration !== undefined && motivoDoVazio === null) {
          input.efeitos?.registrarRecibosDeAgendamento(calendarGeneration, result);
        }
        return result;
      } catch (err) {
        const message = err instanceof Error ? err.message : "unknown_error";
        void auditMcpToolCall({
          ctx: input.ctx,
          toolName: def.name,
          args: argsAudit,
          durationMs: Date.now() - startedAt,
          success: false,
          errorMessage: message,


          ...externalOutcome("erro_externo"),
        });

        anotarEfeito(err instanceof EscritaDoNegocioSemDesfechoError ? "incerto" : "falhou");
        if (err instanceof EscritaDoNegocioSemDesfechoError) {
          logger.error("escrita do negócio sem desfecho; novas escritas recusadas", {
            tool_name: def.name,
            organization_id: input.ctx.organizationId,
            request_id: input.ctx.requestId,
            prazo_ms: PRAZO_ESCRITA_NEGOCIO_MS,
          });
          return {
            error: message,
            resultado_incerto: true,
            mensagem: "There's a write on this deal still without a confirmed outcome. Don't confirm success, don't repeat or try another write: ask the team to check. The operation in progress wasn't canceled.",
          };
        }


        if (err instanceof McpAuthError) {
          logger.error("capacidade ligada na tela e inalcancavel em execucao", {
            tool_name: def.name,
            requires_role: def.requiresRole,
            requires_scope: def.requiresScope,
            actor_role: input.auth.role,
            organization_id: input.ctx.organizationId,
            request_id: input.ctx.requestId,
          });
        }


        if (err instanceof McpAuthError) {
          return { error: recusaDeCapacidadeParaOModelo(def.name) };
        }

        if (remoteWrite) {
          return {
            error: "erro_externo",
            motivo: "erro_externo",
            mensagem:
              `the external system didn't confirm the action "${def.name}" (connection "${def.remotoExterno?.conexao ?? "desconhecida"}"). DON'T tell the customer it was completed. Let them know the team will finish this step and carry on the conversation with what doesn't depend on it.`,
          };
        }
        // Return error to the model rather than throwing — keeps the loop alive.
        return { error: message };
      }
    },
  });
}

export function pickToolsFromMcp(input: PickToolsInput): Record<string, Tool> {
  const result: Record<string, Tool> = {};
  const executeWrite = criarFilaDeEscritasDoNegocio();

  for (const id of input.toolIds) {
    const def = getToolByName(id);
    if (!def) continue;
    if (def.name === HANDOFF_TOOL_NAME && !input.handoffToolEnabled) continue;


    if (catalogEntry(def.name)?.apenasHumano) continue;



    if (deModuloDesligado(def.name, input.modulosLigados ?? [])) continue;



    if (deCapacidadeDesligada(def.name, input.capacidadesLigadas ?? [])) continue;



    if (
      (def.name === DRAFT_PROPOSAL_TOOL_NAME || def.name === PREPARE_PROPOSAL_TOOL_NAME) &&
      !input.proposalAiDraftEnabled
    )
      continue;

    result[def.name] = wrapMcpTool(def, input, executeWrite);
  }

  // Auto-inject handoff tool when enabled even if not in tool_ids — Spec 10
  // §6 step 8 has it conditional on `handoff_tool_enabled` only.
  if (input.handoffToolEnabled && !result[HANDOFF_TOOL_NAME]) {
    const handoff = allTools.find((t) => t.name === HANDOFF_TOOL_NAME);
    if (handoff) {
      result[HANDOFF_TOOL_NAME] = wrapMcpTool(handoff, input, executeWrite);
    }
  }



  if (input.proposalAiDraftEnabled) {
    for (const name of [DRAFT_PROPOSAL_TOOL_NAME, PREPARE_PROPOSAL_TOOL_NAME]) {
      if (deCapacidadeDesligada(name, input.capacidadesLigadas ?? []) || result[name]) continue;
      const tool = allTools.find((t) => t.name === name);
      if (tool) {
        result[name] = wrapMcpTool(tool, input, executeWrite);
      }
    }
  }



  if (input.servidorMcpExterno) {
    const choices = escolhasRemotas(input.toolIds);
    if (choices.length > 0) {
      const occupied = new Set(allTools.map((t) => t.name));
      const remoteTools = definirFerramentasRemotas(
        input.servidorMcpExterno.servidor,
        input.servidorMcpExterno.ferramentas,
        occupied,
        choices,
        {
          // Junta de teste (ver `ServidorMcpExternoMontado.fetch`): em produção
          // vem vazia e a saída usa o guard anti-SSRF.
          ...(input.servidorMcpExterno.fetch ? { fetch: input.servidorMcpExterno.fetch } : {}),

          ...(input.servidorMcpExterno.cabecalhos
            ? { cabecalhos: input.servidorMcpExterno.cabecalhos }
            : {}),
        },


        input.servidorMcpExterno.escritasLiberadas ?? [],
      );


      const identified =
        input.contatoDoTurno !== undefined &&
        input.servidorMcpExterno.contato === input.contatoDoTurno;


      const remoteInput = input.contatoDoTurno
        ? { ...input, ctx: { ...input.ctx, contatoDoTurno: input.contatoDoTurno } }
        : input;
      for (const def of remoteTools) {


        if (input.contatoDoTurno && def.category === "read" && !identified) continue;
        if (input.remotasSoLeitura && def.category !== "read") continue;
        const built = wrapMcpTool(def, remoteInput, executeWrite);

        result[def.name] = def.category === "read" ? marcarLeituraRemota(built) : built;
        if (def.category === "read") input.leiturasRemotas?.add(def.name);
      }
    }
  }

  // Mesma porta das remotas acima — `wrapMcpTool`, auditoria, papel, escopo —,
  // com nomes namespaced (`<slug>__<nome>`).
  for (const assembled of input.servidoresDoAgente ?? []) {
    const occupied = new Set([...allTools.map((t) => t.name), ...Object.keys(result)]);
    const remoteInput = input.contatoDoTurno
      ? { ...input, ctx: { ...input.ctx, contatoDoTurno: input.contatoDoTurno } }
      : input;
    if (assembled.estado === "pronto") {


      if (input.contatoDoTurno && assembled.contato !== input.contatoDoTurno) continue;
      const defs = definirFerramentasDoServidorDoAgente(
        assembled,
        occupied,
        escolhasDoServidor(input.toolIds, assembled.servidor.id),
        input.contatoDoTurno,
      );
      for (const def of defs) {
        if (input.remotasSoLeitura && def.category !== "read") continue;
        const built = wrapMcpTool(def, remoteInput, executeWrite);

        result[def.name] = def.category === "read" ? marcarLeituraRemota(built) : built;
      }
    } else if (!input.contatoDoTurno || assembled.contato !== input.contatoDoTurno) {
      continue;
    }
    const access =
      assembled.servidor.modo === "oauth_por_contato" && !input.remotasSoLeitura
        ? ferramentaDeSolicitarAcesso(assembled)
        : null;
    if (access && !occupied.has(access.name)) {
      result[access.name] = wrapMcpTool(access, remoteInput, executeWrite);
    }
  }

  return result;
}
