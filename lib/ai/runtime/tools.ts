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
  /** Funis em que ESTE agente pode escrever (`ai_agent_versions.pipeline_ids`). */
  pipelineIds?: readonly string[];
  /**
   * Módulos opcionais LIGADOS na instalação (`modulosLigados()`). Ausente vale
   * como nenhum:
   */
  modulosLigados?: readonly ModuloOpcional[];
  /**
   * Capacidades que a ORGANIZAÇÃO ligou (`capacidadesDaOrganizacao()`). Ausente
   * vale como nenhuma, pela mesma razão de `modulosLigados`.
   */
  capacidadesLigadas?: readonly CapacidadeDaOrganizacao[];
  /** Mutable signal — runtime checks after each step. */
  handoffSignal: RuntimeHandoffSignal;
  /** O CONTATO que este turno atende, quando o turno é de uma conversa. */
  contatoDoTurno?: string;
  /**
   * Servidor MCP externo REGISTRADO pela instalação, já com as ferramentas que
   * ele anunciou (#2147).
   */
  servidorMcpExterno?: ServidorMcpExternoMontado;
  /**
   * Servidores MCP DO AGENTE já carregados para este turno (migration 9095),
   * por `carregarServidoresDoAgenteNoTurno`. Ausente/vazio = nenhum.
   */
  servidoresDoAgente?: readonly ServidorDoAgenteNoTurno[];
  /**
   * Coletor: recebe o nome de cada remota do `servidorMcpExterno` MONTADA como
   * LEITURA (`category: "read"` de `definirFerramentasRemotas`).
   */
  leiturasRemotas?: Set<string>;
  /**
   * Só monta remota que montou como LEITURA (as duas metades: marca `leitura`
   * em `tool_ids` E `readOnlyHint` do servidor).
   */
  remotasSoLeitura?: boolean;
  /**
   * O PREDICADO ÚNICO do efeito deste turno (#3333) — ver
   * `lib/ai/runtime/efeito-das-escritas.ts`.
   */
  efeitos?: EfeitoDasEscrituras;
}

/** `lead_id` que é o id do CONTATO do turno → o negócio ABERTO desse contato. */
export async function leadIdDoContatoDoTurno(
  supabase: SupabaseClient,
  organizationId: string,
  contatoDoTurno: string | undefined,
  leadId: unknown,
): Promise<string | null> {
  if (!contatoDoTurno || leadId !== contatoDoTurno) return null;
  const { data, error } = await supabase
    .from("crm_leads")
    .select("id, organization_id, pipeline_id, status, last_activity_at, created_at")
    .eq("organization_id", organizationId)
    .eq("contact_id", contatoDoTurno);
  if (error) return null;
  const candidatos = (data ?? []) as LeadCandidate[];
  if (candidatos.filter((l) => l.status === "open").length !== 1) return null;
  const r = resolveActiveLeadForContact(candidatos);
  return r.routed ? r.leadId : null;
}

/**
 * Uma ESCRITA do agente numa conversa só mira um negócio DO CONTATO desta
 * conversa.
 */
export async function negocioDaEscritaDoTurno(
  supabase: SupabaseClient,
  organizationId: string,
  contatoDoTurno: string,
  leadId: string,
): Promise<
  | { ok: true; leadId: string; trocado: boolean }
  | { ok: false; motivo: "indisponivel" | "sem_negocio" | "negocio_ambiguo"; mensagem: string }
> {
  const { data, error } = await supabase
    .from("crm_leads")
    .select("id, status")
    .eq("organization_id", organizationId)
    .eq("contact_id", contatoDoTurno);
  if (error) {
    // Falha de leitura nunca vira "não é seu negócio": o modelo leria como
    // veredito e pararia de tentar. Mesma disciplina do escopo de funil.
    return {
      ok: false,
      motivo: "indisponivel",
      mensagem: "couldn't check this conversation's deal right now; try again.",
    };
  }
  const negocios = (data ?? []) as Array<{ id: string; status: string }>;
  if (negocios.some((n) => n.id === leadId)) return { ok: true, leadId, trocado: false };
  const abertos = negocios.filter((n) => n.status === "open");
  if (abertos.length === 1) return { ok: true, leadId: abertos[0]!.id, trocado: true };
  if (abertos.length === 0) {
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
const PREPARAR_PROPOSTA_TOOL_NAME = "crm_preparar_proposta";

export function shapeToZodObject(shape: Record<string, z.ZodTypeAny>): z.ZodTypeAny {
  // The MCP tool inputSchema is a Zod *raw shape* (object of zod types).
  if (Object.keys(shape).length === 0) return z.record(z.string(), z.unknown());
  return z.object(shape);
}

function wrapMcpTool(
  def: McpToolDefinition,
  input: PickToolsInput,
  executarEscrita: ReturnType<typeof criarFilaDeEscritasDoNegocio>,
): Tool {
  const inputSchema = shapeToZodObject(def.inputSchema as Record<string, z.ZodTypeAny>);

  // Toda saída desta ponte que ENCERRA uma escrita passa por aqui, com o MESMO
  // desfecho que já vai para o `api_audit_log`:
  const anotarEfeito = (desfecho: DesfechoDaEscrita): void => {
    if (def.category === "read") return;
    input.efeitos?.registrar(def.name, desfecho);
  };

  /**
   * A ESCRITA de servidor MCP externo (#4445) — a única que não grava registro
   * do CRM e a única que depende de liberação explícita para rodar no …
   */
  const escritaRemota = def.remotoExterno !== undefined && def.category !== "read";

  return tool({
    description: def.description,
    inputSchema,
    execute: async (args: unknown) => {
      const startedAt = Date.now();
      const geracaoDaAgenda = ESCRITAS_DE_AGENDAMENTO.has(def.name)
        ? input.efeitos?.iniciarAgendamento() : undefined;
      // Aqui, na fronteira, e não em cada handler. Medido em produção: um
      // agente mandou `owner_user_id:
      const higiene = higienizarUuidsDeAterro(
        def.inputSchema as Record<string, z.ZodTypeAny>,
        (args ?? {}) as Record<string, unknown>,
      );
      const argsRecord = higiene.limpos;
      if ("lead_id" in argsRecord) {
        const traduzido = await leadIdDoContatoDoTurno(
          input.supabase,
          input.ctx.organizationId,
          input.contatoDoTurno,
          argsRecord.lead_id,
        );
        if (traduzido) {
          logger.info("lead_id era o contato do turno — traduzido para o negócio aberto", {
            tool: def.name,
          });
          argsRecord.lead_id = traduzido;
        }
      }
      // O que vai ao audit não é necessariamente o que vai ao handler: a tool
      // pode declarar como tirar PII dos args (ex.: valores de filtro).
      const argsAudit = def.redigirParaAuditoria
        ? def.redigirParaAuditoria(argsRecord)
        : def.remotoExterno && def.category !== "read"
          ? resumirArgumentosDaEscrita(argsRecord)
          : argsRecord;
      // A conexão do servidor externo (#4445) — em toda saída do audit desta
      // chamada, inclusive nas recusas:
      const desfechoExterno = (desfecho: "ok" | "negado" | "erro_externo") =>
        def.remotoExterno === undefined ? {} : { desfecho, conexao: def.remotoExterno.conexao };
      if (higiene.descartados.length > 0) {
        // Não é cosmético: sem esta linha o defeito passa a se curar em
        // silêncio e ninguém descobre que um modelo faz isso o tempo todo.
        logger.info("uuid de aterro descartado do payload da tool", {
          tool: def.name,
          campos: higiene.descartados.join(","),
        });
      }
      try {
        ensureScope(input.auth.scopes, def.requiresScope);
        ensureRole(input.auth.role, def.requiresRole);

        // Durante o atendimento, ferramenta de ESCRITA de servidor MCP externo
        // só roda quando a organização a liberou POR NOME e POR CONEXÃO …
        if (
          input.contatoDoTurno &&
          escritaRemota &&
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
            ...desfechoExterno("negado"),
          });
          anotarEfeito("falhou");
          return recusaDaEscritaNaoLiberada(def.name, def.remotoExterno?.conexao ?? "desconhecida");
        }

        // `write` E `handoff`: a passagem também age sobre uma conversa. A regra
        // e o mapa campo → dono moram em `escopo-das-escritas.ts`;
        if (
          input.contatoDoTurno &&
          def.category !== "read" &&
          def.escritaDelegadaAoContato !== true &&
          def.remotoExterno === undefined
        ) {
          const escopo = await escritaCabeNoTurno(
            input.supabase,
            input.ctx.organizationId,
            input.contatoDoTurno,
            def.name,
            argsRecord,
          );
          if (!escopo.permitido) {
            void auditMcpToolCall({
              ctx: input.ctx,
              toolName: def.name,
              args: argsAudit,
              durationMs: Date.now() - startedAt,
              success: false,
              errorMessage: `contato_da_conversa:${escopo.motivo}`,
            });
            anotarEfeito("falhou");
            return escopo;
          }
        }

        // Só ESCRITA (`write` e `handoff`): `crm_list_followups`, `crm_list_appointments` e irmãs têm
        // `lead_id` e são leituras;
        if (
          input.contatoDoTurno &&
          def.category !== "read" &&
          // `lead_id` de ferramenta remota é id DO SISTEMA DE FORA (#4445), não
          // uuid de `crm_leads`:
          def.remotoExterno === undefined &&
          typeof argsRecord.lead_id === "string"
        ) {
          const alvo = await negocioDaEscritaDoTurno(
            input.supabase,
            input.ctx.organizationId,
            input.contatoDoTurno,
            argsRecord.lead_id,
          );
          if (!alvo.ok) {
            void auditMcpToolCall({
              ctx: input.ctx,
              toolName: def.name,
              args: argsAudit,
              durationMs: Date.now() - startedAt,
              success: false,
              errorMessage: `negocio_da_conversa:${alvo.motivo}`,
            });
            anotarEfeito("falhou");
            return { permitido: false, motivo: alvo.motivo, mensagem: alvo.mensagem };
          }
          if (alvo.trocado) {
            // Não é cosmético: é a única forma de saber que o modelo chuta, e
            // com que frequência.
            logger.info("lead_id fora do contato do turno — trocado pelo negócio aberto dele", {
              tool: def.name,
            });
            argsRecord.lead_id = alvo.leadId;
          }
        }

        // Aqui, e não dentro de cada handler: `moveLeadHandler` e irmãos servem
        // o agente, a rota HTTP sob sessão E as automações.
        const veredito = await podeChamarFerramenta({
          ferramenta: def.name,
          argumentos: argsRecord,
          escopo: input.pipelineIds,
          // A escrita delegada ao contato age na conta DELE no terceiro, não em
          // negócio do CRM:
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
            // `throw` e não `null`: erro de consulta precisa virar
            // `indisponivel` lá dentro, nunca "fora do escopo".
            if (error) throw new Error(error.message);
            return (data as { pipeline_id: string } | null)?.pipeline_id ?? null;
          },
          /** O negócio ABERTO de um contato — para `funil_vem_do_contato`. */
          resolveLeadDoContato: async (contactId) => {
            const { data, error } = await input.supabase
              .from("crm_leads")
              .select("id, organization_id, pipeline_id, status, last_activity_at, created_at")
              .eq("organization_id", input.ctx.organizationId)
              .eq("contact_id", contactId);
            // `throw` e não desfecho: erro de consulta vira `indisponivel` lá dentro,
            // nunca "fora do escopo" — a mesma razão do irmão acima.
            if (error) throw new Error(error.message);

            const r = resolveActiveLeadForContact((data ?? []) as LeadCandidate[]);
            if (r.routed) return { tipo: "lead" as const, leadId: r.leadId };
            return r.reason === "ambiguous_open_leads"
              ? { tipo: "ambiguo" as const, quantos: r.candidateIds.length }
              : { tipo: "sem_lead" as const };
          },
        });

        if (!veredito.permitido) {
          const explicacao = recusaParaOModelo(veredito) ?? "action not allowed.";
          void auditMcpToolCall({
            ctx: input.ctx,
            toolName: def.name,
            args: argsAudit,
            durationMs: Date.now() - startedAt,
            success: false,
            errorMessage: `escopo_de_funil:${veredito.motivo}`,
          });
          // Devolve TEXTO em vez de lançar: o modelo lê, entende por que foi
          // recusado e segue a conversa.
          anotarEfeito("falhou");
          return { permitido: false, motivo: veredito.motivo, mensagem: explicacao };
        }

        // O contato do turno como CONTEXTO ao lado de `ctx.organizationId`, e
        // não como argumento que o modelo escreve:
        const result = await executarEscrita(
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

        // "Não achei" NÃO é sucesso (#484).
        const motivoDoVazio = def.motivoDoVazio?.(result) ?? null;

        // O TERMO desta chamada, quando a tool declara um (#484, caminho 2).
        const termoBuscado = def.termoBuscado?.(argsRecord as never) ?? null;

        // Recusa devolvida PELO HANDLER também não é sucesso (#2158, #4342):
        const recusa = recusaDaChamada(result);
        if (recusa !== null) {
          void auditMcpToolCall({
            ctx: input.ctx,
            toolName: def.name,
            args: argsAudit,
            durationMs: Date.now() - startedAt,
            success: false,
            errorMessage: rotuloDaRecusa(recusa),
            desfecho: "recusa",
            ...(recusa.codigo === null ? {} : { motivo: recusa.codigo }),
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
            ? desfechoExterno("ok")
            : { desfecho: "sem_resultado" as const, motivo: motivoDoVazio }),
          ...(termoBuscado === null ? {} : { termo: termoBuscado }),
        });
        // O MESMO critério do audit: vazio declarado não é efeito (#484).
        anotarEfeito(motivoDoVazio === null ? "produziu_efeito" : "falhou");
        if (geracaoDaAgenda !== undefined && motivoDoVazio === null) {
          input.efeitos?.registrarRecibosDeAgendamento(geracaoDaAgenda, result);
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
          // O terceiro não respondeu, recusou ou estourou o tempo: `erro_externo`
          // é o desfecho que separa "o ERP falhou" de "a configuração recusou" …
          ...desfechoExterno("erro_externo"),
        });
        // Escrita sem desfecho NÃO é falha: ninguém sabe se ela aconteceu.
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
        // Recusa por papel/scope NAO e erro de execucao — e defeito de
        // configuracao:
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
        // ⚠️ O QUE VOLTA AO MODELO NÃO É A MENSAGEM TÉCNICA quando a recusa é de
        // papel. Medido com LLM real:
        if (err instanceof McpAuthError) {
          return { error: recusaDeCapacidadeParaOModelo(def.name) };
        }
        // A FALHA DO SISTEMA EXTERNO NÃO DERRUBA O ATENDIMENTO (#4445).
        if (escritaRemota) {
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
  const executarEscrita = criarFilaDeEscritasDoNegocio();

  for (const id of input.toolIds) {
    const def = getToolByName(id);
    if (!def) continue;
    if (def.name === HANDOFF_TOOL_NAME && !input.handoffToolEnabled) continue;

    // Capacidade `apenasHumano` NÃO é montada no turno do agente.
    if (catalogEntry(def.name)?.apenasHumano) continue;

    // Módulo opcional desligado nesta instalação (doc 37): a capacidade não
    // existe aqui, então nem chega ao modelo — mesmo que a versão publicada do …
    if (deModuloDesligado(def.name, input.modulosLigados ?? [])) continue;

    // Capacidade que a ORGANIZAÇÃO desligou: a ferramenta não é oferecida ao
    // modelo, mesmo marcada na versão do agente.
    if (deCapacidadeDesligada(def.name, input.capacidadesLigadas ?? [])) continue;

    // A chave da VERSÃO DO AGENTE manda nos dois sentidos: antes ela só
    // impedia o acréscimo automático, e a ferramenta vinda do pacote `vender` …
    if (
      (def.name === DRAFT_PROPOSAL_TOOL_NAME || def.name === PREPARAR_PROPOSTA_TOOL_NAME) &&
      !input.proposalAiDraftEnabled
    )
      continue;

    result[def.name] = wrapMcpTool(def, input, executarEscrita);
  }

  // Auto-inject handoff tool when enabled even if not in tool_ids — Spec 10
  // §6 step 8 has it conditional on `handoff_tool_enabled` only.
  if (input.handoffToolEnabled && !result[HANDOFF_TOOL_NAME]) {
    const handoff = allTools.find((t) => t.name === HANDOFF_TOOL_NAME);
    if (handoff) {
      result[HANDOFF_TOOL_NAME] = wrapMcpTool(handoff, input, executarEscrita);
    }
  }

  // A ferramenta de rascunho entra sozinha quando a chave da versão está
  // ligada — o preparo vai junto, nas mesmas condições:
  if (input.proposalAiDraftEnabled) {
    for (const nome of [DRAFT_PROPOSAL_TOOL_NAME, PREPARAR_PROPOSTA_TOOL_NAME]) {
      if (deCapacidadeDesligada(nome, input.capacidadesLigadas ?? []) || result[nome]) continue;
      const tool = allTools.find((t) => t.name === nome);
      if (tool) {
        result[nome] = wrapMcpTool(tool, input, executarEscrita);
      }
    }
  }

  // Depois de tudo: as remotas somam às compiladas e nunca substituem nenhuma
  // (o nome colidindo é descartado lá em `definirFerramentasRemotas`, com o …
  if (input.servidorMcpExterno) {
    const escolhas = escolhasRemotas(input.toolIds);
    if (escolhas.length > 0) {
      const ocupados = new Set(allTools.map((t) => t.name));
      const remotas = definirFerramentasRemotas(
        input.servidorMcpExterno.servidor,
        input.servidorMcpExterno.ferramentas,
        ocupados,
        escolhas,
        {
          // Junta de teste (ver `ServidorMcpExternoMontado.fetch`): em produção
          // vem vazia e a saída usa o guard anti-SSRF.
          ...(input.servidorMcpExterno.fetch ? { fetch: input.servidorMcpExterno.fetch } : {}),
          // A identidade do contato, resolvida no banco por `carregar.ts`.
          ...(input.servidorMcpExterno.cabecalhos
            ? { cabecalhos: input.servidorMcpExterno.cabecalhos }
            : {}),
        },
        // #4445 — as escritas liberadas PARA ESTA CONEXÃO, já resolvidas pela
        // carga. Sem a lista (instalação que nunca configurou), `[]`:
        input.servidorMcpExterno.escritasLiberadas ?? [],
      );
      // O servidor carrega a identidade DESTE contato? Só então a leitura
      // remota serve a uma conversa.
      const identificado =
        input.contatoDoTurno !== undefined &&
        input.servidorMcpExterno.contato === input.contatoDoTurno;
      // Com contato, a auditoria da remota leva o `contact_id` da conversa
      // (`metadata.contact_id`, em `auditMcpToolCall`).
      const entradaDaRemota = input.contatoDoTurno
        ? { ...input, ctx: { ...input.ctx, contatoDoTurno: input.contatoDoTurno } }
        : input;
      for (const def of remotas) {
        // ESCOLHA (b), item 8, em dois níveis. O primeiro é
        // `carregarServidorMcpExterno`, que só carrega servidor para turno com …
        if (input.contatoDoTurno && def.category === "read" && !identificado) continue;
        if (input.remotasSoLeitura && def.category !== "read") continue;
        const montada = wrapMcpTool(def, entradaDaRemota, executarEscrita);
        // A prévia libera só a remota marcada aqui (ver `leitura-remota.ts`).
        result[def.name] = def.category === "read" ? marcarLeituraRemota(montada) : montada;
        if (def.category === "read") input.leiturasRemotas?.add(def.name);
      }
    }
  }

  // Mesma porta das remotas acima — `wrapMcpTool`, auditoria, papel, escopo —,
  // com nomes namespaced (`<slug>__<nome>`).
  for (const montado of input.servidoresDoAgente ?? []) {
    const ocupados = new Set([...allTools.map((t) => t.name), ...Object.keys(result)]);
    const entradaDaRemota = input.contatoDoTurno
      ? { ...input, ctx: { ...input.ctx, contatoDoTurno: input.contatoDoTurno } }
      : input;
    if (montado.estado === "pronto") {
      // Defesa em profundidade, a mesma do servidor compartilhado: em turno com
      // contato, só monta o que está amarrado A ESTE contato.
      if (input.contatoDoTurno && montado.contato !== input.contatoDoTurno) continue;
      const defs = definirFerramentasDoServidorDoAgente(
        montado,
        ocupados,
        escolhasDoServidor(input.toolIds, montado.servidor.id),
        input.contatoDoTurno,
      );
      for (const def of defs) {
        if (input.remotasSoLeitura && def.category !== "read") continue;
        const montada = wrapMcpTool(def, entradaDaRemota, executarEscrita);
        // #4317 — a MESMA marca do servidor externo da organização (#3575):
        result[def.name] = def.category === "read" ? marcarLeituraRemota(montada) : montada;
      }
    } else if (!input.contatoDoTurno || montado.contato !== input.contatoDoTurno) {
      continue;
    }
    const acesso =
      montado.servidor.modo === "oauth_por_contato" && !input.remotasSoLeitura
        ? ferramentaDeSolicitarAcesso(montado)
        : null;
    if (acesso && !ocupados.has(acesso.name)) {
      result[acesso.name] = wrapMcpTool(acesso, entradaDaRemota, executarEscrita);
    }
  }

  return result;
}
