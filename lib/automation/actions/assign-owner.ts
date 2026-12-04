
import { registerAction } from "@/lib/automation/actions";
import { writeWithMarker, markerInheritedFromEvent } from "@/lib/automation/parada-no-assistido";
import type { ActionCtx, ActionResultDetail } from "@/lib/automation/types";
import type { Actor } from "@/lib/api/handlers/types";
import {
  resolveAssignmentDestination,
  type DestinationContact,
  type Discard,
  type ResolvedDestination,
  type DestinationDeal,
} from "@/lib/automation/destino-do-atribuir";
import { resolveOwnerPatch } from "@/lib/leads/owner-patch";
import { rotuloDoMembro } from "@/lib/users/rotulo-do-atendente";


type RotationOutcome =
  | { user_id: string; posicao: number }
  | { motivo: "sem_rodizio" | "fila_vazia" | "ninguem_disponivel" | "lead_nao_encontrado" };


type ContextDeal = { id: string; contact_id?: string | null };


async function nameOfPerson(ctx: ActionCtx, userId: string): Promise<string> {
  const { data } = await ctx.admin.auth.admin.getUserById(userId);
  return rotuloDoMembro({
    full_name: data?.user?.user_metadata?.full_name as string | undefined,
    user_id: userId,
  });
}


function actorOfRule(ctx: ActionCtx): Actor {
  return { type: "webhook_source", id: ctx.ruleId, ...markerInheritedFromEvent(ctx.event) };
}


async function executeRotation(ctx: ActionCtx, leadId: string): Promise<ActionResultDetail> {


  const { data, error } = await writeWithMarker(
    ctx.admin.rpc("fn_automation_rodizio_atribuir", {
      p_org: ctx.organizationId,
      p_rule: ctx.ruleId,
      p_lead: leadId,

      p_event: ctx.event.id,
    }),
    actorOfRule(ctx),
  );
  if (error) return { type: "assign_owner", status: "failed", error: error.message };
  const outcome = data as RotationOutcome | null;
  if (outcome && "user_id" in outcome) {
    const name = await nameOfPerson(ctx, outcome.user_id);
    return {
      type: "assign_owner",
      status: "success",
      detail: {
        user_id: outcome.user_id,
        posicao: outcome.posicao,
        nome: name,
        explicacao: `${name}'s turn, position ${outcome.posicao} in the round-robin queue.`,
      },
    };
  }
  switch (outcome?.motivo) {
    case "ninguem_disponivel":
      return { type: "assign_owner", status: "skipped", detail: { reason: "ninguem_disponivel" } };
    case "fila_vazia":
      return { type: "assign_owner", status: "skipped", detail: { reason: "fila_vazia" } };
    case "lead_nao_encontrado":
      return { type: "assign_owner", status: "failed", error: "lead_nao_encontrado" };
    default:


      return { type: "assign_owner", status: "failed", error: "sem_rodizio" };
  }
}


function optionsOfHandoff(config: Record<string, unknown>): { contato: boolean; conversas: boolean } {
  return { contato: config.contato === true, conversas: config.conversas === true };
}


async function contactOfDeal(ctx: ActionCtx, lead: ContextDeal): Promise<string | null> {
  const ofContext = (ctx.context.contact as { id?: string } | undefined)?.id;
  if (ofContext) return ofContext;
  if (lead.contact_id !== undefined) return lead.contact_id;
  const { data } = await ctx.admin
    .from("crm_leads")
    .select("contact_id")
    .eq("id", lead.id)
    .eq("organization_id", ctx.organizationId)
    .maybeSingle();
  return (data as { contact_id?: string | null } | null)?.contact_id ?? null;
}


async function transferPortfolio(ctx: ActionCtx, contactId: string, userId: string): Promise<string | null> {
  const { error } = await ctx.admin.rpc("fn_definir_carteira_do_cliente", {
    p_org: ctx.organizationId,
    p_actor: null,
    p_contact: contactId,
    p_dono: userId,
    p_origem: "automacao",
  });
  return error ? error.message : null;
}


async function transferConversations(
  ctx: ActionCtx,
  contactId: string,
  userId: string,
): Promise<{ movidas: number } | { erro: string }> {
  const { data, error } = await ctx.admin.rpc("fn_passar_conversas_do_contato", {
    p_org: ctx.organizationId,
    p_contact: contactId,
    p_dono: userId,
  });
  if (error) return { erro: error.message };
  return { movidas: typeof data === "number" ? data : 0 };
}


type Eligibility =
  | { ok: true }
  | { ok: false; motivo: "user_not_in_org" | "invalid_owner" }
  | { ok: false; indeterminado: string };

async function checkEligibility(ctx: ActionCtx, userId: string): Promise<Eligibility> {
  const { data: member, error: errorOfQuery } = await ctx.admin
    .from("user_organizations")
    .select("user_id, role")
    .eq("organization_id", ctx.organizationId)
    .eq("user_id", userId)
    .is("revoked_at", null)
    .maybeSingle();
  if (errorOfQuery) {


    return { ok: false, indeterminado: errorOfQuery.message };
  }
  if (!member) return { ok: false, motivo: "user_not_in_org" };
  if (member.role === "viewer") {

    return { ok: false, motivo: "invalid_owner" };
  }
  return { ok: true };
}


async function applyHandoff(
  ctx: ActionCtx,
  lead: ContextDeal,
  userId: string,
  config: Record<string, unknown>,
): Promise<ActionResultDetail> {
  const options = optionsOfHandoff(config);


  if (!options.contato && !options.conversas) {
    return { type: "assign_owner", status: "success", detail: { user_id: userId } };
  }

  const contactId = await contactOfDeal(ctx, lead);
  if (!contactId) {


    return { type: "assign_owner", status: "success", detail: { user_id: userId, passagem: "sem_contato" } };
  }

  const detail: Record<string, unknown> = { user_id: userId };
  let failedPortfolio = false;
  let failedConversations = false;

  if (options.contato) {
    const errorOfPortfolio = await transferPortfolio(ctx, contactId, userId);
    if (errorOfPortfolio) {
      failedPortfolio = true;
      detail.carteira = "falhou";
      detail.erro = errorOfPortfolio;
    } else {
      detail.carteira = "ok";
    }
  }

  if (options.conversas) {
    const conversations = await transferConversations(ctx, contactId, userId);
    if ("erro" in conversations) {
      failedConversations = true;
      detail.conversas = "falhou";


      if (detail.erro === undefined) detail.erro = conversations.erro;
    } else {
      detail.conversas = { movidas: conversations.movidas };
    }
  }



  if (failedPortfolio) {
    return { type: "assign_owner", status: "failed", error: "carteira_nao_passou", detail: detail };
  }
  if (failedConversations) {
    return { type: "assign_owner", status: "failed", error: "conversas_nao_passaram", detail: detail };
  }
  return { type: "assign_owner", status: "success", detail: detail };
}


async function assignAPerson(
  ctx: ActionCtx,
  lead: ContextDeal,
  userId: string,
  config: Record<string, unknown>,
): Promise<ActionResultDetail> {
  const patchResult = resolveOwnerPatch({ owner_user_id: userId });
  if (!patchResult.ok || !patchResult.patch) {
    return { type: "assign_owner", status: "failed", error: "invalid_owner" };
  }

  const { error } = await writeWithMarker(
    ctx.admin
      .from("crm_leads")
      .update({
        ...patchResult.patch,
        assigned_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", lead.id)
      .eq("organization_id", ctx.organizationId),
    actorOfRule(ctx),
  );
  if (error) return { type: "assign_owner", status: "failed", error: error.message };

  return applyHandoff(ctx, lead, userId, config);
}


function withDestination(result: ActionResultDetail, destination: ResolvedDestination): ActionResultDetail {
  const discarded: Discard[] = destination.descartes;
  return {
    ...result,
    detail: {
      ...(result.detail ?? {}),
      destino: destination.motivo,
      ...(discarded.length > 0 ? { descartes: discarded } : {}),
    },
  };
}


function explanationOfDestination(reason: ResolvedDestination["motivo"], name: string): string {
  switch (reason) {
    case "responsavel_do_negocio":
      return `Went to ${name}, the deal's owner.`;
    case "dono_da_carteira":
      return `Went to ${name}, the owner of the customer's account.`;
    case "fallback_fixo":
      return `None of the deal's destinations worked: went to ${name}, the fixed fallback person.`;
    default:
      return `Went to ${name}.`;
  }
}


const CHAIN_LIMIT = 4;


async function executeDestinationDynamic(
  ctx: ActionCtx,
  lead: ContextDeal,
  config: Record<string, unknown>,
): Promise<ActionResultDetail> {
  const refused: string[] = [];
  let attempt = 0;
  while (attempt < CHAIN_LIMIT) {
    attempt += 1;


    const destination = resolveAssignmentDestination(
      ctx.context.lead as DestinationDeal,
      ctx.context.contact as DestinationContact,
      config,
      refused,
    );

    if (destination.user_id) {
      const eligibility = await checkEligibility(ctx, destination.user_id);
      if (!eligibility.ok && "indeterminado" in eligibility) {
        return {
          type: "assign_owner",
          status: "failed",
          error: "membro_indeterminado",
          detail: { reason: "membro_indeterminado", erro: eligibility.indeterminado },
        };
      }
      if (!eligibility.ok) {


        refused.push(destination.user_id);
        continue;
      }
      const result = await assignAPerson(ctx, lead, destination.user_id, config);


      if (result.status !== "success") return withDestination(result, destination);
      const name = await nameOfPerson(ctx, destination.user_id);
      return withDestination(
        {
          ...result,
          detail: { ...(result.detail ?? {}), nome: name, explicacao: explanationOfDestination(destination.motivo, name) },
        },
        destination,
      );
    }

    if (destination.motivo === "fallback_rodizio") {
      return viaQueueOfRotation(ctx, lead, config, destination);
    }



    return {
      type: "assign_owner",
      status: "failed",
      error: "sem_destino",
      detail: {
        destino: destination.motivo,
        explicacao:
          "Nobody could receive this deal: the owner and the customer's portfolio don't exist or are off the team, and the fallback couldn't take it either. The deal was left without an owner.",
        ...(destination.descartes.length > 0 ? { descartes: destination.descartes } : {}),
      },
    };
  }

  return { type: "assign_owner", status: "failed", error: "sem_destino", detail: { destino: "sem_destino" } };
}


async function viaQueueOfRotation(
  ctx: ActionCtx,
  lead: ContextDeal,
  config: Record<string, unknown>,
  destination: ResolvedDestination,
): Promise<ActionResultDetail> {
  const outcome = await executeRotation(ctx, lead.id);
  if (outcome.status !== "success") return outcome;
  const userId = (outcome.detail as { user_id?: unknown } | undefined)?.user_id;
  if (typeof userId !== "string") return outcome;
  const handoff = await applyHandoff(ctx, lead, userId, config);


  return withDestination(
    { ...handoff, detail: { ...(outcome.detail ?? {}), ...(handoff.detail ?? {}) } },
    destination,
  );
}

async function execute(ctx: ActionCtx, config: Record<string, unknown>): Promise<ActionResultDetail> {
  if (config.modo === "rodizio") {
    const lead = ctx.context.lead as { id: string } | undefined;
    if (!lead) return { type: "assign_owner", status: "skipped", detail: { reason: "missing_input" } };
    return executeRotation(ctx, lead.id);
  }

  const lead = ctx.context.lead as ContextDeal | undefined;
  if (config.modo === "destino") {
    if (!lead) return { type: "assign_owner", status: "skipped", detail: { reason: "missing_input" } };
    return executeDestinationDynamic(ctx, lead, config);
  }

  const userId = typeof config.user_id === "string" ? config.user_id : null;
  if (!userId || !lead) return { type: "assign_owner", status: "skipped", detail: { reason: "missing_input" } };

  const elegibilidade = await checkEligibility(ctx, userId);
  if (!elegibilidade.ok) {
    if ("indeterminado" in elegibilidade) {
      return {
        type: "assign_owner",
        status: "failed",
        error: "membro_indeterminado",
        detail: { reason: "membro_indeterminado", erro: elegibilidade.indeterminado },
      };
    }
    return { type: "assign_owner", status: "failed", error: elegibilidade.motivo };
  }

  return assignAPerson(ctx, lead, userId, config);
}

registerAction({ type: "assign_owner", execute });
