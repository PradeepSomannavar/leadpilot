import { originFromAutomationEvent } from "@/lib/atendimento/origem-automacao";
/**
 * Ação `create_or_move_lead` — reusa os handlers core de /api/v1/leads
 * (mesmo caminho que REST/MCP) em vez de duplicar a lógica de criação/move.
 */
import { registerAction } from "@/lib/automation/actions";
import { marcaHerdadaDoEvento } from "@/lib/automation/parada-no-assistido";
import { mensagemDeErro } from "@/lib/automation/actions/erro-legivel";
import { ApiError } from "@/lib/api/types";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import type { ActionCtx, ActionResultDetail } from "@/lib/automation/types";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { createLeadHandler, moveLeadHandler } from "@/app/api/v1/leads/_handler";
import {
  escolheEtapaDeDestino,
  type EtapaDoFunil,
  type OrigemParaClonar,
} from "@/lib/leads/clonar-para-funil";
import { criarCloneNoFunil } from "@/lib/leads/clone-com-anexos";
// MESMA transferência do roteador de intenção (#2155): duas implementações de
// "trocar de funil" divergiriam na primeira mudança de uma delas.
import { COLUNAS_DA_ORIGEM, transfereParaOFunil } from "@/lib/leads/transfere-para-o-funil";
// O degrau compartilhado com a captação por webhook (#3101): "o negócio aberto
// do contato neste funil" é UMA pergunta, com um dono só.
import { negocioAbertoDoContato } from "@/lib/leads/negocio-aberto-do-contato";

/** O que a linha do tempo diz de quem levou o card — o roteador de intenção diz outra coisa. */
const RAZAO_DA_AUTOMACAO = "Moved to another pipeline by the automation";

async function execute(ctx: ActionCtx, config: Record<string, unknown>): Promise<ActionResultDetail> {
  const pipelineId = typeof config.pipeline_id === "string" ? config.pipeline_id : null;
  const stageId = typeof config.stage_id === "string" ? config.stage_id : null;
  if (!pipelineId || !stageId) {
    return { type: "create_or_move_lead", status: "failed", error: "missing_config" };
  }
  // Quando a etapa de destino fecha o negócio como perdido, o `moveLeadHandler`
  // exige o motivo (issue #917) — e até aqui a ação não tinha o que informar …
  const motivoDaPerda = typeof config.lost_reason === "string" ? config.lost_reason.trim() : "";

  const handlerCtx: HandlerCtx = {
    organization_id: ctx.organizationId,
    // Doc 301 = B: a regra que rodou por causa da IA no assistido passa a marca
    // adiante — o card que ela move dispara o gatilho de etapa e, se a etapa …
    actor: { type: "webhook_source", id: ctx.ruleId, ...marcaHerdadaDoEvento(ctx.event) },
    requestId: `rule:${ctx.ruleId}`,
  };
  // A LINHA INTEIRA do negócio, como `buildContext` a lê (`select *` de
  // `crm_leads`):
  const lead = ctx.context.lead as OrigemParaClonar | undefined;
  const contact = ctx.context.contact as
    | { id: string; name?: string | null; display_name?: string | null; phone_number?: string | null }
    | undefined;

  // `?? undefined` porque `OrigemParaClonar.contact_id` admite `null` (a linha
  // do banco) e `publicaNoContexto` aceita `string | undefined`.
  const contactId = contact?.id ?? lead?.contact_id ?? undefined;
  handlerCtx.serviceOrigin = contactId
    ? (await originFromAutomationEvent(ctx, contactId)) ?? { kind: "unavailable", reason: "origin_capture_failed" }
    : { kind: "unavailable", reason: "origin_capture_failed" };

  try {
    if (lead) {
      if (lead.pipeline_id !== pipelineId) {
        // O caminho que TRANSFERE (`transfereParaOFunil`, o mesmo da rota
        // `POST /api/v1/leads/[id]/clone`) era alcançável SÓ pelo ramo por …
        if (ctx.event?.event_type === "lead.tag_added") {
          // UMA TRANSFERÊNCIA POR EVENTO: o motor monta `context` uma vez e o
          // passa a TODAS as regras aplicáveis (`engine.ts`), e o …
          if (lead.id !== ctx.event.entity_id) {
            return {
              type: "create_or_move_lead",
              status: "failed",
              error: "lead_already_transferred_in_event",
            };
          }
          const transferencia = await transfereParaOFunil(ctx.admin, ctx.organizationId, handlerCtx, lead, pipelineId, stageId, RAZAO_DA_AUTOMACAO);
          if (!transferencia.ok) {
            return { type: "create_or_move_lead", status: "failed", error: transferencia.error };
          }
          // O CLONE é o negócio das próximas ações da regra — não o que fechou.
          publicaNoContexto(ctx, transferencia.clone, contactId);
          return {
            type: "create_or_move_lead",
            status: "success",
            detail: {
              transferido: String(transferencia.clone.id ?? ""),
              origem: lead.id,
              anexos: transferencia.anexos.copiados,
              ...(transferencia.anexos.falhas > 0
                ? { anexos_com_falha: transferencia.anexos.falhas }
                : {}),
            },
          };
        }

        // A agência fecha no funil de VENDAS e acompanha no funil de
        // PÓS-VENDA. O que a issue mediu:
        if (ctx.event?.event_type === "lead.won") {
          // UMA CONTINUAÇÃO POR EVENTO — a mesma guarda do `lead.tag_added`:
          if (typeof ctx.event.entity_id === "string" && ctx.event.entity_id !== lead.id) {
            return {
              type: "create_or_move_lead",
              status: "failed",
              error: "lead_already_transferred_in_event",
            };
          }

          const { data: etapas, error: etapasErr } = await ctx.admin
            .from("crm_stages")
            .select("id, pipeline_id, position, is_won, is_lost, is_archived")
            .eq("organization_id", ctx.organizationId)
            .eq("pipeline_id", pipelineId)
            .eq("is_archived", false)
            .order("position", { ascending: true });
          if (etapasErr) {
            return { type: "create_or_move_lead", status: "failed", error: etapasErr.message };
          }
          // A MESMA escolha de etapa da transferência e do `/clone`:
          const destino = escolheEtapaDeDestino((etapas ?? []) as EtapaDoFunil[], stageId);
          if (!destino.ok) {
            return { type: "create_or_move_lead", status: "failed", error: destino.texto };
          }

          // NÃO DUPLICAR (#2769, item 3): a chave é o NEGÓCIO de origem, não o
          // contato.
          const { data: continuacao, error: continuacaoErr } = await ctx.admin
            .from("crm_leads")
            .select("*")
            .eq("organization_id", ctx.organizationId)
            .eq("pipeline_id", pipelineId)
            .eq("source_metadata->clonado_de->>lead_id", lead.id)
            .limit(1)
            .maybeSingle();
          if (continuacaoErr) {
            return { type: "create_or_move_lead", status: "failed", error: continuacaoErr.message };
          }
          if (continuacao) {
            // As ações seguintes da regra enxergam a MESMA continuação que
            // enxergaram da primeira vez.
            publicaNoContexto(ctx, continuacao as Record<string, unknown>, contactId);
            return {
              type: "create_or_move_lead",
              status: "success",
              detail: { ja_existia: String((continuacao as { id?: unknown }).id ?? ""), origem: lead.id },
            };
          }

          // O card novo nasce COM os anexos da origem (#4544). Os documentos da
          // venda (voucher, apólice, bilhete) ficam no card de Vendas, e o …
          const { clone: criado, anexos } = await criarCloneNoFunil(ctx.admin, handlerCtx, lead, destino.etapa, {
            ajustes: { retomado_de_lead_id: null },
          });
          // O card novo é o negócio que as ações seguintes da regra enxergam.
          publicaNoContexto(ctx, criado, contactId);
          return {
            type: "create_or_move_lead",
            status: "success",
            detail: {
              criado: String(criado.id ?? ""),
              origem: lead.id,
              anexos: anexos.copiados,
              ...(anexos.falhas > 0 ? { anexos_com_falha: anexos.falhas } : {}),
            },
          };
        }
        return { type: "create_or_move_lead", status: "failed", error: "cross_pipeline_move_not_allowed" };
      }

      // Com a porta de `lead.won` aberta para `create_or_move_lead`, este ramo
      // (mesmo funil) volta a ser alcançável — e é EXATAMENTE o que a #1528 …
      if (ctx.event?.event_type === "lead.won") {
        return {
          type: "create_or_move_lead",
          status: "failed",
          error: "continuacao_exige_outro_funil",
        };
      }
      const movido = await moveLeadHandler(ctx.admin, handlerCtx, lead.id, {
        to_stage_id: stageId,
        ...(motivoDaPerda ? { lost_reason: motivoDaPerda } : {}),
      });
      publicaNoContexto(ctx, movido, contactId);
      return { type: "create_or_move_lead", status: "success", detail: { moved: lead.id } };
    }
    if (contact) {
      // Gatilho de CONTATO não traz lead no contexto (`lib/automation/engine.ts`),
      // e sem isto a ação chamada de "criar/mover" só sabia criar:
      const existente = await negocioAbertoDoContato(ctx.admin, ctx.organizationId, contact.id, pipelineId);
      if (existente) {
        const movido = await moveLeadHandler(ctx.admin, handlerCtx, existente.id, {
          to_stage_id: stageId,
          ...(motivoDaPerda ? { lost_reason: motivoDaPerda } : {}),
        });
        publicaNoContexto(ctx, movido, contact.id);
        return { type: "create_or_move_lead", status: "success", detail: { moved: existente.id } };
      }

      // Até aqui a busca era SÓ no funil de destino, e o contato que já tinha
      // negócio aberto em outro funil não era encontrado — a execução caía no …
      const emOutroFunil = await negocioAbertoEmOutroFunil(ctx, contact.id, pipelineId);
      if (emOutroFunil) {
        const transferencia = await transfereParaOFunil(ctx.admin, ctx.organizationId, handlerCtx, emOutroFunil, pipelineId, stageId, RAZAO_DA_AUTOMACAO);
        if (!transferencia.ok) {
          return { type: "create_or_move_lead", status: "failed", error: transferencia.error };
        }
        // O CLONE é o negócio das próximas ações da regra — não o que fechou.
        publicaNoContexto(ctx, transferencia.clone, contact.id);
        return {
          type: "create_or_move_lead",
          status: "success",
          detail: { transferido: String(transferencia.clone.id ?? ""), origem: emOutroFunil.id },
        };
      }
      const created = await createLeadHandler(ctx.admin, handlerCtx, {
        pipeline_id: pipelineId,
        stage_id: stageId,
        // O título nasce do MESMO resolvedor das telas. Remontado à mão, ele
        // gravava `Contato 543134@lid` no card do funil — e título de lead …
        title: nomeDoContato(contact) ?? contact.phone_number ?? "Lead from the automation",
        contact_id: contact.id,
        source: "automation",
      } as Parameters<typeof createLeadHandler>[2]);
      publicaNoContexto(ctx, created, contact.id);
      return { type: "create_or_move_lead", status: "success", detail: { created: String(created.id) } };
    }
    return { type: "create_or_move_lead", status: "skipped", detail: { reason: "no_lead_or_contact" } };
  } catch (err) {
    return {
      type: "create_or_move_lead",
      status: "failed",
      error: codigoDaRecusa(err),
    };
  }
}

/** O CÓDIGO da recusa quando o erro é uma recusa de negócio — nunca o texto. */
function codigoDaRecusa(err: unknown): string {
  if (err instanceof ApiError) return err.code;
  return mensagemDeErro(err);
}

/** O negócio ABERTO do contato em qualquer OUTRO funil, se houver um. */
async function negocioAbertoEmOutroFunil(
  ctx: ActionCtx,
  contactId: string,
  pipelineId: string,
): Promise<OrigemParaClonar | null> {
  const { data } = await ctx.admin
    .from("crm_leads")
    .select(COLUNAS_DA_ORIGEM)
    .eq("organization_id", ctx.organizationId)
    .eq("contact_id", contactId)
    .eq("status", "open")
    .neq("pipeline_id", pipelineId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data as OrigemParaClonar | null) ?? null;
}



/** As ações seguintes da MESMA regra passam a enxergar o lead. */
function publicaNoContexto(ctx: ActionCtx, row: Record<string, unknown>, contactId?: string): void {
  // A LINHA INTEIRA, mesclada com o que já havia no contexto — nunca um objeto
  // com três campos.
  const anterior = (ctx.context.lead ?? {}) as Record<string, unknown>;
  ctx.context.lead = {
    ...anterior,
    ...row,
    contact_id: row.contact_id ?? contactId ?? anterior.contact_id ?? null,
  };
}

registerAction({ type: "create_or_move_lead", execute });
