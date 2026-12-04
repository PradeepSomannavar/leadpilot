import { writeWithMarker, assistedModeMarker } from "@/lib/automation/parada-no-assistido";
import { guardServiceEffect } from "@/lib/atendimento/fronteira-server";
import { observeServiceOrigin } from "@/lib/atendimento/origem";
import { createAdminClient } from "@/lib/supabase/admin";
import { armarProximaRevisaoNoCard } from "@/lib/revisao-por-km/no-card";
import { logger } from "@/lib/logger";
import { idsDeContatosPessoais } from "@/app/api/v1/conversations/_handler";
/**
 * Core handlers for /api/v1/leads.
 *
 * REST covers: createLeadHandler (POST), updateLeadHandler (PATCH).
 * MCP uses: listLeadsHandler, getLeadHandler, and the above (S-13.04).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { ApiError } from "@/lib/api/types";
import type { Actor, HandlerCtx } from "@/lib/api/handlers/types";
import { audit } from "@/lib/audit";
import { traduzir } from "@/lib/i18n/dicionario";
import { resolveOwnerPatch, type OwnerPatch, type OwnerPatchInput } from "@/lib/leads/owner-patch";
import { emitLeadActivity, stageChangeReason } from "@/lib/leads/activity-emitter";
import { listaLegivel } from "@/lib/leads/activity-vocabulary";
import { camposAlterados } from "@/lib/leads/campos-alterados";
import { valoresAntesDepois } from "@/lib/leads/valores-audit";
import {
  mencionaRecorrencia,
  recorrenciaParaGravar,
  type RecorrenciaNoPatch,
} from "@/lib/leads/valor-recorrente";
import { RECUSA_DE_TROCA_DE_FUNIL } from "@/lib/leads/clonar-para-funil";
import {
  camposQueMudaram,
  defsDoPadraoDoFunil,
  erroDePadrao,
  recusasDePadrao,
} from "@/lib/leads/padrao-do-campo";
import { testaComPrazo } from "@/lib/leads/padrao-do-campo-no-servidor";
import { canonizaOpcoesDoFunil } from "@/lib/leads/opcao-do-campo-no-servidor";
import {
  RECUSA_RETOMADA_ETAPA_INDISPONIVEL,
  RECUSA_RETOMADA_LEAD_ABERTO,
  RECUSA_RETOMADA_SEM_ETAPA,
  camposCopiadosNaRetomada,
  modoDeReabertura,
  recusaReabertura,
} from "@/lib/leads/reabertura";
import {
  camposComAnexo,
  recusaDeCamposObrigatorios,
  recusaDeMotivoDoGanho,
  settingsDoFunil,
  validaCamposExigidos,
} from "@/lib/leads/campos-exigidos";
import { ORIGEM_DA_PLANILHA } from "@/lib/leads/planilha";
import { registraFalhaDeAtividade } from "@/lib/leads/activity-write-failure";
import { organizationCurrency } from "@/lib/catalogo/moeda-da-org";
import {
  desativaRecorrenciaDoNegocio,
  recorrenciaDoNegocio,
} from "@/lib/financeiro/recorrencia-do-negocio";
import {
  decideMotivoDaPerda,
  recusaDeMotivoDaPerdaPeloBanco,
} from "@/lib/leads/motivo-da-perda";
import { motivosDaCategoria } from "@/lib/leads/motivos-de-perda-do-funil";
import type { CreateLeadInput, UpdateLeadInput } from "@/lib/schemas";
import { ehCorrecaoDeMovimentoDaIa } from "@/lib/leads/correcao-humana";
import { ocultarProvaMetaNaResposta, removerProvaMetaLeadSubmitted } from "@/lib/leads/prova-meta-lead-submitted";
import { ehRecusaDaVisibilidadeDoFunil } from "@/lib/leads/recusa-da-visibilidade";
import { posicaoDeEntradaNaEtapa } from "@/lib/kanban/entrada-na-etapa";

type SB = SupabaseClient;

const LEAD_COLS = "*";

/**
 * Applies the ownership rule (0070) and validates agent tenancy.
 *
 * The FK guarantees the agent EXISTS, not that it's in the SAME org — without this check, a
 * leaked id would assign the deal to an agent from another tenant. A `null` return
 * means the caller did not mention an owner.
 */
async function ownerPatchOrThrow(
  supabase: SB,
  ctx: HandlerCtx,
  input: OwnerPatchInput,
  /** During an edit, the owner the lead ALREADY has: resending it isn't an assignment. */
  currentOwner: string | null = null,
): Promise<OwnerPatch | null> {
  const result = resolveOwnerPatch(input);
  if (!result.ok) {
    throw new ApiError(
      422,
      "validation_failed",
      undefined,
      ctx.requestId,
      traduzir("A lead has one owner: provide owner_user_id OR owner_agent_id.", ctx.idioma ?? "en"),
    );
  }
  if (!result.patch) return null;

  if (result.patch.owner_agent_id !== null) {
    const { data: agent, error: agentErr } = await supabase
      .from("ai_agents")
      .select("id")
      .eq("id", result.patch.owner_agent_id)
      .eq("organization_id", ctx.organization_id)
      .is("archived_at", null)
      .maybeSingle();

    if (agentErr) {
      throw new ApiError(500, "internal_error", undefined, ctx.requestId, agentErr.message);
    }
    if (!agent) {
      throw new ApiError(
        422,
        "validation_failed",
        undefined,
        ctx.requestId,
        traduzir("Agent not found in this organization.", ctx.idioma ?? "en"),
      );
    }
  }

  // The human owner goes through the same question as the agent above: does this belong to this
  // organization? The `owner_user_id` FK only guarantees the person EXISTS — without
  // this, an id from another company (or someone who was offboarded) would become the
  // deal owner. G3-04 rule, same as bulk-assign and the `assign_owner` automation:
  // non-revoked membership and a role above viewer.
  //
  // ADMIN client, filtered by the context org: RLS on `user_organizations`
  // only shows an `agent` their own row, and the session client would reject
  // every legitimate colleague.
  //
  // Resending the lead's existing owner isn't an assignment: without this exception,
  // a lead whose owner was offboarded could no longer be edited by someone sending
  // the full form.
  const owner = result.patch.owner_user_id;
  if (owner !== null && owner !== currentOwner) {
    const { data: member, error: memberError } = await createAdminClient()
      .from("user_organizations")
      .select("role")
      .eq("organization_id", ctx.organization_id)
      .eq("user_id", owner)
      .is("revoked_at", null)
      .maybeSingle();

    if (memberError) {
      throw new ApiError(500, "internal_error", undefined, ctx.requestId, memberError.message);
    }
    if (!member || member.role === "viewer") {
      throw new ApiError(
        422,
        "validation_failed",
        undefined,
        ctx.requestId,
        traduzir("The owner isn't an active agent in this organization.", ctx.idioma ?? "en"),
      );
    }
  }

  return result.patch;
}

/**
 * A lead's contact must belong to THIS organization.
 *
 * The `crm_leads_contact_id_fkey` references only `contacts(id)`: it accepts a
 * contact from any company. Every lead writer — UI, MCP, server
 * token, automation, import, inbound webhook, prospecting, clone —
 * goes through `createLeadHandler`/`updateLeadHandler`, so the check belongs here.
 *
 * Same 404 for "doesn't exist" and "belongs to another organization" (pattern from
 * `app/api/v1/agenda/agendamentos/_handler.ts`): the response must not confirm
 * that the id exists elsewhere. It also runs BEFORE the INSERT, so a nonexistent UUID
 * doesn't become a 500 with the FK message.
 */
async function contactFromOrgOrThrow(supabase: SB, ctx: HandlerCtx, contactId: string): Promise<void> {
  const { data: contact, error: contactError } = await supabase
    .from("contacts")
    .select("id, is_personal")
    .eq("id", contactId)
    .eq("organization_id", ctx.organization_id)
    .maybeSingle();

  if (contactError) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, contactError.message);
  }
  if (!contact) {
    throw new ApiError(
      404,
      "not_found",
      undefined,
      ctx.requestId,
      traduzir("Contact not found.", ctx.idioma ?? "en"),
    );
  }
  // Personal contacts are outside the operation (spec 21, decision 3): no deal
  // is created or changes owner/stage for one — 403 without leaking contact data.
  if ((contact as { is_personal?: boolean }).is_personal === true) {
    throw new ApiError(
      403,
      "forbidden",
      undefined,
      ctx.requestId,
      traduzir("Contact marked as personal.", ctx.idioma ?? "en"),
    );
  }
}

/**
 * Is the deal's EFFECTIVE contact personal? (spec 21, decision 3).
 *
 * `contactFromOrgOrThrow` covers the NEW contact requested by the body; this covers what
 * it doesn't see: the contact the deal ALREADY has (update without changing contact, move,
 * resume) and reads (get list/record). Without this check, marking it personal after
 * opening the deal would let the write through a door that was already open.
 * Missing = not personal (the 404 for a nonexistent contact comes from another guard).
 */
async function isEffectiveContactPersonal(
  supabase: SB,
  ctx: HandlerCtx,
  contactId: string | null | undefined,
): Promise<boolean> {
  if (!contactId) return false;
  const { data, error } = await supabase
    .from("contacts")
    .select("is_personal")
    .eq("id", contactId)
    .eq("organization_id", ctx.organization_id)
    .maybeSingle();
  if (error) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, error.message);
  }
  return (data as { is_personal?: boolean } | null)?.is_personal === true;
}

/** Standard 403 refusal for writes to personal contacts (same message as the send veto). */
async function refusePersonalWrite(
  supabase: SB,
  ctx: HandlerCtx,
  contactId: string | null | undefined,
): Promise<void> {
  if (await isEffectiveContactPersonal(supabase, ctx, contactId)) {
    throw new ApiError(
      403,
      "forbidden",
      undefined,
      ctx.requestId,
      traduzir("Contact marked as personal.", ctx.idioma ?? "en"),
    );
  }
}

/**
 * The `trg_lead_so_liga_a_propria_empresa` trigger (migration 0403) rejects with
 * SQLSTATE `PT404`/`PT422` a contact or owner from outside the organization. The
 * guards above respond first; this covers the window between checking and writing
 * (a membership revoked in between) with the SAME response, not a 500.
 *
 * `42501` is the `crm_leads` policy (`fn_can_view_lead`) rejecting the row:
 * the writer wouldn't be able to see the deal after it was written — in "own" mode an
 * attendant starts without an owner, and in "own_and_unassigned" mode with a colleague as owner. It's a permission
 * issue, not a system failure: 403, not 500 "try again," because
 * trying again will never fix it.
 */
function refuseDatabaseGuard(
  ctx: HandlerCtx,
  error: { code?: string; message?: string } | null,
): ApiError | null {
  if (error?.code === "PT404") {
    return new ApiError(
      404,
      "not_found",
      undefined,
      ctx.requestId,
      traduzir("Contact not found.", ctx.idioma ?? "en"),
    );
  }
  if (error?.code === "PT422") {
    return new ApiError(
      422,
      "validation_failed",
      undefined,
      ctx.requestId,
      traduzir("The owner isn't an active agent in this organization.", ctx.idioma ?? "en"),
    );
  }
  // Only the `crm_leads` policy (the rule lives in the predicate); a missing GRANT's 42501
  // remains a 500 with the database message.
  if (ehRecusaDaVisibilidadeDoFunil(error)) {
    return new ApiError(
      403,
      "forbidden",
      undefined,
      ctx.requestId,
      traduzir(
        "No permission to save this deal: based on the visibility set in the organization, it would fall outside what you can see.",
        ctx.idioma ?? "en",
      ),
    );
  }
  return null;
}

function actorAuditPayload(actor: Actor): {
  actorUserId: string | null;
  metadataActor: Record<string, unknown>;
} {
  if (actor.type === "user") {
    return { actorUserId: actor.id, metadataActor: { actor_type: "user" } };
  }
  if (actor.type === "webhook_source") {
    return {
      actorUserId: null,
      // The INHERITED mark (doc 301 = B): the rule ran because of AI in assisted mode.
      metadataActor: { actor_type: "webhook_source", actor_id: actor.id, ...assistedModeMarker(actor) },
    };
  }
  // SERVER TOKEN is its own case, not the `else` for `ai_agent`: without this
  // line it would be audited as an AI agent, and the audit would claim an
  // integration is an agent — the one thing audit must not do is
  // lie about who acted.
  if (actor.type === "api_token") {
    return {
      actorUserId: null,
      metadataActor: { actor_type: "api_token", actor_api_token_id: actor.id },
    };
  }
  return {
    actorUserId: null,
    metadataActor: {
      actor_type: "ai_agent",
      actor_id: actor.id,
      ...(actor.api_token_id ? { actor_api_token_id: actor.api_token_id } : {}),
      // Doc 301 = B: the AI action in assisted mode holds the automation that speaks to the customer.
      ...assistedModeMarker(actor),
    },
  };
}

// ---------------------------------------------------------------------------
// list (MCP-only for now; no REST GET in this wave)
// ---------------------------------------------------------------------------

export interface ListLeadsQuery {
  pipeline_id?: string;
  stage_id?: string;
  status?: "open" | "won" | "lost";
  owner_user_id?: string;
  /** Exact `lost_reason` (issue #1537) — filter lost deals by reason. */
  lost_reason?: string;
  /** Loss-reason category (issue #1537), resolved from the pipeline. */
  lost_reason_category?: string;
  /** Only this contact's deals — the agent turn's scope, in the WHERE, before the limit. */
  contact_id?: string;
  limit?: number;
  cursor?: string | null;
}

export interface ListLeadsResult {
  leads: Array<Record<string, unknown>>;
  cursor: string | null;
  has_more: boolean;
}

interface LeadCursor {
  created_at: string;
  id: string;
}
function encLeadCursor(p: LeadCursor): string {
  return Buffer.from(JSON.stringify(p), "utf8").toString("base64url");
}
function decLeadCursor(raw: string): LeadCursor | null {
  try {
    const p = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as LeadCursor;
    if (typeof p.id !== "string" || typeof p.created_at !== "string") return null;
    return p;
  } catch {
    return null;
  }
}

export async function listLeadsHandler(
  supabase: SB,
  ctx: HandlerCtx,
  q: ListLeadsQuery,
): Promise<ListLeadsResult> {
  const limit = Math.min(Math.max(q.limit ?? 50, 1), 100);
  // ⚠️ The organization filter is the FIRST clause, not an optional one among
  // the following clauses. MCP uses a service-role client, so RLS doesn't apply: without it,
  // the listing exposed deals from EVERY organization in the database to the model.
  //
  // This was the third hole of the same family in this file, and the quietest —
  // reading doesn't return an error, so nothing broke; the agent just started to "know"
  // things that aren't its own. Pipeline scope built on top of an
  // organization-leaking path would be a locked door in a house without walls.
  let query = supabase
    .from("crm_leads")
    .select(LEAD_COLS)
    .eq("organization_id", ctx.organization_id)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit + 1);

  if (q.pipeline_id) query = query.eq("pipeline_id", q.pipeline_id);
  if (q.stage_id) query = query.eq("stage_id", q.stage_id);
  if (q.status) query = query.eq("status", q.status);
  if (q.owner_user_id) query = query.eq("owner_user_id", q.owner_user_id);
  if (q.contact_id) query = query.eq("contact_id", q.contact_id);
  // Personal-contact deals are not listed (spec 21, step 12 — excluded from reads):
  // the SAME id primitive as the inbox list (`conversations/_handler.ts`),
  // before the limit, so the cursor and `has_more` describe the visible set.
  const pessoais = await idsDeContatosPessoais(supabase, ctx.organization_id);
  if (pessoais.length > 0) {
    query = query.not("contact_id", "in", `(${pessoais.join(",")})`);
  }
  // #1537 — filter by loss reason and category. Category is NOT a column: it
  // comes from the pipeline's `settings.lost_reasons`, so find its labels
  // and filter by them. Only LOST deals have a meaningful reason; a
  // category filter alone doesn't force status (someone looking for "Customer" may
  // want any tab), but an open lead has no `lost_reason`.
  if (q.lost_reason) query = query.eq("lost_reason", q.lost_reason);
  if (q.lost_reason_category) {
    const { data: pipelines, error: pipelinesError } = await supabase
      .from("crm_pipelines")
      .select("id, settings")
      .eq("organization_id", ctx.organization_id);
    if (pipelinesError) throw new ApiError(500, "internal_error", undefined, ctx.requestId, pipelinesError.message);
    const escopados = q.pipeline_id
      ? (pipelines ?? []).filter((f) => f.id === q.pipeline_id)
      : (pipelines ?? []);
    const allowed = motivosDaCategoria(
      escopados.map((f) => ({ settings: f.settings })),
      q.lost_reason_category,
    );
    if (allowed.length === 0) return { leads: [], cursor: null, has_more: false };
    query = query.in("lost_reason", allowed);
  }

  if (q.cursor) {
    const c = decLeadCursor(q.cursor);
    if (!c) {
      throw new ApiError(
        400,
        "invalid_cursor",
        undefined,
        ctx.requestId,
        traduzir("Invalid cursor.", ctx.idioma ?? "en"),
      );
    }
    query = query.or(
      `created_at.lt.${c.created_at},and(created_at.eq.${c.created_at},id.lt.${c.id})`,
    );
  }

  const { data, error } = await query;
  if (error) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, error.message);
  }
  const rows = (data ?? []) as Array<Record<string, unknown>>;
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  const cursor =
    hasMore && last
      ? encLeadCursor({ created_at: String(last.created_at), id: String(last.id) })
      : null;
  return { leads: page.map(ocultarProvaMetaNaResposta), cursor, has_more: hasMore };
}

// ---------------------------------------------------------------------------
// get
// ---------------------------------------------------------------------------

export async function getLeadHandler(
  supabase: SB,
  ctx: HandlerCtx,
  leadId: string,
): Promise<Record<string, unknown>> {
  // ⚠️ `.eq("organization_id")` is NOT redundant with RLS — it protects the
  // AGENT path. This function is called from two sides with opposite guarantees:
  // the HTTP route with a session client (RLS protects it) and MCP
  // tools with `createAdminClient()` (`lib/mcp/server.ts:39`), which
  // **bypasses RLS**. Without this line, an agent from one organization could READ another's deal
  // — measured, not assumed: `tests/invariants/mcp-nao-alcanca-outro-tenant.test.ts`
  // failed here before this filter. This is anti-pattern 10 in CLAUDE.md.
  const { data, error } = await supabase
    .from("crm_leads")
    .select(LEAD_COLS)
    .eq("organization_id", ctx.organization_id)
    .eq("id", leadId)
    .maybeSingle();
  if (error) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, error.message);
  }
  if (!data) {
    // 404, not 403: saying "it exists, but isn't yours" would confirm the existence of
    // someone else's resource to a caller who guessed its id.
    throw new ApiError(
      404,
      "not_found",
      undefined,
      ctx.requestId,
      traduzir("Lead not found.", ctx.idioma ?? "en"),
    );
  }
  // Personal-contact deals disappear even by direct link (spec 21, step 12): the same
  // 404 as "doesn't exist," to avoid revealing that it's there — mirrors the 404 for
  // a personal contact conversation in `conversations/_handler.ts`.
  if (await isEffectiveContactPersonal(supabase, ctx, (data as { contact_id?: string | null }).contact_id)) {
    throw new ApiError(
      404,
      "not_found",
      undefined,
      ctx.requestId,
      traduzir("Lead not found.", ctx.idioma ?? "en"),
    );
  }
  return ocultarProvaMetaNaResposta(data as Record<string, unknown>);
}

// ---------------------------------------------------------------------------
// create
// ---------------------------------------------------------------------------

export async function createLeadHandler(
  supabase: SB,
  ctx: HandlerCtx,
  input: CreateLeadInput & {
    custom_fields?: Record<string, unknown>;
    source_metadata?: Record<string, unknown>;
    /** Internal (inbound webhook) — idempotency via uniq_crm_leads_org_source_external. */
    external_id?: string;
    /**
     * Internal (inbound webhook) — the SOURCE that created this card (issue #2316,
     * migration 0683).
     *
     *
     * This stamp answers "who owns this card" so an integration update reaches only the
     * card from its own source, and it is durable by
     * design: the `webhook_lead_captures` row is pruned after 365 days. It doesn't come
     * from the request body — the capture route passes it, having resolved the
     * source by `path_token`.
     */
    webhook_source_id?: string | null;
    /**
     * Internal (spreadsheet import). Marks `lead.created` with
     * `metadata.via`, and the "Lead created" follow-up trigger doesn't enroll in a
     * batch those imported from a spreadsheet. It doesn't come from the request body.
     */
    via_planilha?: boolean;
    /**
     * Internal (clone to another pipeline, via UI or automation). The owner came
     * from the SOURCE deal, not the requester: if they can no longer be an owner
     * (offboarded, became a viewer, agent archived), the clone is created unassigned and the
     * timeline says why — moving a deal between pipelines must not fail
     * because someone left the company. It doesn't come from the request body.
     */
    dono_herdado?: boolean;
    /**
     * Internal (resume a lost deal, issue #1538). The NEW deal points
     * to the closed deal it's trying again: this is the `retomado_de_lead_id` column
     * (migration 0425) used to derive "attempts until won." It doesn't come from the
     * request body — the resume route creates it (or the
     * MCP tool `crm_retomar_lead`), never the generic POST.
     */
    retomado_de_lead_id?: string | null;
    /**
     * Internal (clone, transfer between pipelines, resume): the SOURCE deal's `custom_fields`.
     * The default rule (#2730) judges only what differs
     * from it — the inherited value was already stored, and changing pipelines must not be
     * blocked by old data no one touched, same as the edit rule.
     * It doesn't come from the request body.
     */
    custom_fields_da_origem?: Record<string, unknown> | null;
  },
  options: {
    /**
     * `false` ONLY for the capture webhook (`app/api/v1/webhooks/in/[token]`): a
     * form lead enters the pipeline even if the source's default stage requires
     * a field the form didn't send. Product decision (#2295), not a
     * consequence of the rule — to revert, remove the argument from that route.
     *
     * This is an option, not `ctx.actor.type`: `webhook_source` is also the actor for
     * the `create_or_move_lead` automation and prospecting, which remain subject to the rule.
     * It doesn't come from the request body, like the other internal options.
     */
    exigirCamposDaEtapa?: boolean;
    /**
     * `false` ONLY for the capture webhook, for the same reason as the previous option: the
     * form lead is created with the value as received, even outside the field's
     * default (#2730). Rejecting it would lose the lead; format validation is applied
     * when someone edits the field on the record.
     */
    exigirPadraoDoCampo?: boolean;
    /**
     * `true` ONLY for the capture webhook (#3508): a value that doesn't match
     * any option of a select field is accepted AS RECEIVED, instead of rejected.
     * A match is stored as the option's `value` on every path —
     * this option only determines what to do with a non-match, and rejecting it would lose the form lead
     * (same decision as #2295 and #2730).
     */
    manterForaDaLista?: boolean;
  } = {},
): Promise<Record<string, unknown>> {
  // Validate that the stage belongs to the pipeline in the active organization.
  const { data: stage, error: stageErr } = await supabase
    .from("crm_stages")
    .select("id, pipeline_id, organization_id")
    .eq("id", input.stage_id)
    .maybeSingle();

  if (stageErr) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, stageErr.message);
  }
  if (!stage || stage.organization_id !== ctx.organization_id) {
    throw new ApiError(
      404,
      "not_found",
      undefined,
      ctx.requestId,
      traduzir("Stage not found.", ctx.idioma ?? "en"),
    );
  }
  if (stage.pipeline_id !== input.pipeline_id) {
    throw new ApiError(
      422,
      "stage_pipeline_mismatch",
      undefined,
      ctx.requestId,
      traduzir("Stage doesn't belong to the specified pipeline.", ctx.idioma ?? "en"),
    );
  }

  // BOTH rules in this creation read the SAME pipeline `settings` — required fields
  // (#2295, below) and the value DEFAULT (#2730) — so the row is
  // queried only once. And neither is queried when there's nothing to check: the capture
  // webhook, exempt from both, reads the pipeline only when it has `custom_fields`, because
  // of the option rule below. An inherited value from another deal isn't
  // judged (see `custom_fields_da_origem`), only what differs from it.
  //
  // The SELECT-FIELD OPTION rule (#3508) is the THIRD rule to read these `settings`
  // — and why the lookup now also happens during capture: a form
  // sending "sao paulo" must store the option's `value` (`sp`), which requires
  // knowing the list. Values outside the list are stored raw during capture (see
  // `manterForaDaLista`); API and MCP reject them.
  const bodyFields = input.custom_fields ?? {};
  const initialSlice =
    input.custom_fields_da_origem !== undefined
      ? camposQueMudaram(bodyFields, input.custom_fields_da_origem)
      : bodyFields;
  const creationSettings =
    options.exigirCamposDaEtapa !== false || Object.keys(initialSlice).length > 0
      ? await settingsDoFunil(supabase, input.pipeline_id)
      : null;

  // ── SELECT-FIELD OPTION (#3508) — incoming value becomes the `value` ─────────
  //
  // SAME rule as the record form (`lib/leads/campos-pesquisaveis`, via
  // `opcao-do-campo-no-servidor`): matches by `value`, `label`, or alias, ignoring
  // case, accents, and spaces, and stores the option's `value`. A non-match is
  // rejected with 422 `custom_field_value_not_in_list` — except during capture, which
  // passes `manterForaDaLista` (rejecting it would lose the form lead).
  //
  // Deliberately BEFORE the default rule: the next rule must judge what WILL be
  // stored (`sp`), not the text that arrived (`São Paulo`).
  if (Object.keys(initialSlice).length > 0) {
    const { mudados } = canonizaOpcoesDoFunil(creationSettings, initialSlice, ctx, options);
    if (Object.keys(mudados).length > 0) {
      input = { ...input, custom_fields: { ...input.custom_fields, ...mudados } };
    }
  }

  // Recompute the DEFAULT rule's slice from the start using what will be
  // stored — the only difference is the canonical `value` for matched fields.
  const fieldsToJudge =
    options.exigirPadraoDoCampo === false
      ? {}
      : input.custom_fields_da_origem !== undefined
        ? camposQueMudaram(input.custom_fields, input.custom_fields_da_origem)
        : input.custom_fields ?? {};

  // ── DEFAULT (#2730) — field value must MATCH before the deal is created ───────
  //
  // SAME rule as the form and API (`lib/leads/padrao-do-campo`): regex
  // from `settings.fields[].padrao`, with the OWNER's wording in the rejection. It runs
  // BEFORE required-field validation because it checks what's already been entered —
  // "two" for "Children's ages" isn't a missing field; it's an invalid value.
  //
  // Fail-open, like the rest of the system: `settingsDoFunil` returns `null` when
  // the read fails, `defsDoPadraoDoFunil` returns an empty list, and creation proceeds
  // as before — the rule can only govern what it can read.
  if (Object.keys(fieldsToJudge).length > 0) {
    const refusals = recusasDePadrao(
      defsDoPadraoDoFunil(creationSettings, "negocio"),
      fieldsToJudge,
      testaComPrazo,
    );
    if (refusals.length > 0) throw erroDePadrao(refusals, ctx.requestId, ctx.idioma);
  }

  // ── THE STAGE WHERE A DEAL IS CREATED IS ALSO AN ENTRY (issue #1710) ────────
  //
  // Creating directly in a required-field stage is the SAME trigger as dragging: the pipeline
  // that requires a field to RECEIVE the deal requires it here too. Without this check,
  // creation put the deal on the column with a blank field and the requirement was checked only on the
  // NEXT write — the deal was already there.
  //
  // This handler creates deals for ALL clients (REST `POST
  // /api/v1/leads`, MCP tool `crm_create_lead`, `NewLeadDialog` with
  // `stage_id`, spreadsheet import, `create_or_move_lead` automation — creation
  // and pipeline transfer — and prospecting), so all paths use the SAME rule function
  // and the SAME 422 rejection with `details.faltando`.
  // The exception is the capture webhook, which passes `exigirCamposDaEtapa: false`
  // (see `opcoes` above).
  //
  // The queried `settings` belong to the DESTINATION pipeline — `input.pipeline_id`, which
  // the check above just proved owns the stage. `desfecho: null`, as in
  // clone and resume: creation doesn't close the deal, so `ao_ganhar`/`ao_perder`
  // don't apply here. The value judged by the rule is what the deal WILL have:
  // the body's `custom_fields`.
  //
  // FAIL-OPEN, like the rest of the rule (`settingsDoFunil` returns `null` when
  // the read fails): a pipeline without `obrigatorio_em` validates `faltando: []`, and
  // creation proceeds byte-for-byte as before — the rule remains opt-in.
  if (options.exigirCamposDaEtapa !== false) {
    const fieldVerdict = validaCamposExigidos({
      lead: { custom_fields: input.custom_fields ?? {} },
      settingsDoFunil: creationSettings,
      destino: { stageId: stage.id, desfecho: null },
      motivoDeGanho: null,
      // THE FILE isn't checked here (#3433): the attachment lives in
      // `crm_lead_attachments.lead_id` and can only be uploaded after the deal
      // exists. Without this option, a stage requiring a document rejected EVERY
      // creation (422) with no way forward. The requirement returns on the next move,
      // batch operation, or close — that's where `camposComAnexo` is actually checked.
      semAnexosAinda: true,
    });
    if (fieldVerdict.faltando.length > 0) {
      const recusa = recusaDeCamposObrigatorios(fieldVerdict.faltando, ctx.idioma);
      throw new ApiError(
        422,
        recusa.codigo,
        { faltando: fieldVerdict.faltando },
        ctx.requestId,
        recusa.mensagem,
      );
    }
  }

  if (input.contact_id) await contactFromOrgOrThrow(supabase, ctx, input.contact_id);

  // ── WHERE A NEW CARD ENTERS THE COLUMN (issue #3461, item 1) ──────────────
  //
  // It used to be `MAX + 1000`: the card was created BELOW every other card, and the conversation
  // started in the Inbox appeared at the bottom of the column. Now it enters ABOVE
  // the first card (`posicaoDeEntradaNaEtapa`, MIN − 1000) — the rule quick replies
  // have used since migration 0729. The same column still reads ONE row;
  // only the end of the range changes.
  const { data: firstRow, error: firstError } = await supabase
    .from("crm_leads")
    .select("position_in_stage")
    .eq("stage_id", input.stage_id)
    // The second argument is EXPLICIT (not supabase-js's default): invariant-suite fakes
    // `FakeQuery` read `opts.ascending` without a guard, and
    // a one-argument `.order(col)` made them fail with `Cannot read
    // properties of undefined (reading 'ascending')` — a failure in a file OUTSIDE the diff
    // that reviewers wouldn't see. `true` is what the default did: the first card in the column
    // has the LOWEST position.
    .order("position_in_stage", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (firstError) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, firstError.message);
  }
  const nextPosition = posicaoDeEntradaNaEtapa(
    firstRow?.position_in_stage == null ? null : Number(firstRow.position_in_stage),
  );

  // Creating with an owner but no owner_kind is silent drift (the CHECK allows
  // null kind): the lead would have an owner but disappear from kind-based filters and metrics.
  const withoutOwner = { owner_user_id: null, owner_agent_id: null, owner_kind: null } satisfies OwnerPatch;
  let discardedInheritedOwner = false;
  let ownerPatch: OwnerPatch;
  try {
    ownerPatch = (await ownerPatchOrThrow(supabase, ctx, input)) ?? withoutOwner;
  } catch (error) {
    if (!(input.dono_herdado && error instanceof ApiError && error.status === 422)) throw error;
    ownerPatch = withoutOwner;
    discardedInheritedOwner = true;
  }

  // A new lead's currency is the one declared by the ORGANIZATION, not a literal.
  // `"BRL"` here (and the `.default("BRL")` removed from `createLeadSchema`) made
  // every organization using pesos or dollars create leads in reais: correct amount,
  // wrong symbol — the same bug migration 0208 had already fixed
  // in the product catalog. Same function as that fix, for the same reason
  // (one read, consistent across write paths).
  //
  // The extra read happens only when the caller DIDN'T send currency: REST requests with
  // `currency` in the body pass through. Spreadsheet imports and the capture
  // webhook DON'T send it — they used to hardcode `"BRL"`, so a lead in an organization
  // using euros was created in reais — and come through here. This must not break creation:
  // `moedaDaOrganizacao` falls back to the default and leaves a trace (console.error +
  // Sentry) instead of throwing.
  const currency = input.currency ?? (await organizationCurrency(supabase, ctx.organization_id));

  const serviceOrigin = ctx.serviceOrigin ?? await observeServiceOrigin(createAdminClient(), ctx.organization_id, input.contact_id ?? null);
  await guardServiceEffect();
  const { data: lead, error: insErr } = await supabase
    .from("crm_leads")
    .insert({
      organization_id: ctx.organization_id,
      pipeline_id: input.pipeline_id,
      stage_id: input.stage_id,
      title: input.title,
      description: input.description ?? null,
      contact_id: input.contact_id ?? null,
      value_cents: input.value_cents ?? null,
      // RECURRING VALUE — the three columns from slice 1 of #3602, ALWAYS
      // named (null when the deal has no recurrence). `value_cents`
      // above remains the ONE-TIME value: nothing is added, which is why the card
      // can display "R$ 3,000 + R$ 500/month". The trio's consistency
      // (null recurring value ⇒ null frequency and duration; recurring value without
      // frequency ⇒ monthly) is enforced by the pure rule, SAME as PATCH.
      ...recorrenciaParaGravar(input),
      currency,
      ...ownerPatch,
      assigned_at:
        ownerPatch.owner_kind === null ? null : new Date().toISOString(),
      expected_close_date: input.expected_close_date ?? null,
      tags: input.tags ?? [],
      source: input.source,
      source_metadata: removerProvaMetaLeadSubmitted(input.source_metadata),
      external_id: input.external_id ?? null,
      webhook_source_id: input.webhook_source_id ?? null,
      custom_fields: input.custom_fields ?? {},
      retomado_de_lead_id: input.retomado_de_lead_id ?? null,
      status: "open",
      position_in_stage: nextPosition,
      created_by_user_id: ctx.actor.type === "user" ? ctx.actor.id : null,
    })
    .select(LEAD_COLS)
    .single();

  const recusaNoInsert = refuseDatabaseGuard(ctx, insErr);
  if (recusaNoInsert) throw recusaNoInsert;

  // ── LOSS WITHOUT A REASON DURING CREATION (issue #2743) ────────────────────
  //
  // Creating in a loss stage is the ONLY write path where this
  // handler reaches the `fn_validate_lost_reason_required` trigger without checking first:
  // drag, move, bulk, close, and `/lose`
  // call `decideMotivoDaPerda` BEFORE writing, and this request has no
  // `lost_reason` (`CreateLeadInput` doesn't declare it). The trigger raises
  // `22023` — without this line, the catch-all below returned 500
  // `internal_error` with the raw database message, which Sentry counts as an
  // internal defect (#2743, measured in the #2713 proof).
  //
  // SAME safety net used by `moveLeadHandler`, `bulk`, `encerramento`,
  // and drag — one question, one answer: the database rejection becomes a BUSINESS
  // rejection (422 `lost_reason_required`, translated message), while a database
  // error of another class remains untouched as a 500.
  const recusaDeMotivoNoInsert = recusaDeMotivoDaPerdaPeloBanco(insErr, ctx.idioma);
  if (recusaDeMotivoNoInsert) {
    throw new ApiError(
      422,
      recusaDeMotivoNoInsert.codigo,
      undefined,
      ctx.requestId,
      recusaDeMotivoNoInsert.mensagem,
    );
  }

  if (insErr || !lead) {
    throw new ApiError(
      500,
      "internal_error",
      undefined,
      ctx.requestId,
      insErr?.message ?? traduzir("Failed to create lead.", ctx.idioma ?? "en"),
    );
  }

  if (discardedInheritedOwner) {
    const leadId = (lead as { id: string }).id;
    const activity = await emitLeadActivity(supabase, {
      organizationId: ctx.organization_id,
      leadId,
      contactId: input.contact_id ?? null,
      type: "lead_edited",
      sourceModule: "crm",
      sourceId: leadId,
      actor: ctx.actor,
      reason: "Created with no owner: whoever handled the original deal no longer works at this company",
      payload: { fields: ["owner_user_id", "owner_agent_id"], motivo: "dono_da_origem_inativo" },
    });
    if (!activity.ok) {
      await registraFalhaDeAtividade(supabase, {
        organizationId: ctx.organization_id,
        leadId,
        tipo: "lead_edited",
        origem: "leads/_handler.createLeadHandler",
        erro: activity.error,
        requestId: ctx.requestId,
      });
    }
  }

  const a = actorAuditPayload(ctx.actor);
  await createAdminClient()
    .rpc("emit_event", {
      p_event_type: "lead.created",
      p_entity_kind: "crm_lead",
      p_entity_id: (lead as { id: string }).id,
      p_payload: {
        service_origin: serviceOrigin,
        pipeline_id: (lead as { pipeline_id: string }).pipeline_id,
        stage_id: (lead as { stage_id: string }).stage_id,
        title: (lead as { title: string }).title,
      },
      p_metadata: {
        request_id: ctx.requestId,
        ...a.metadataActor,
        ...(input.via_planilha ? { via: ORIGEM_DA_PLANILHA } : {}),
      },
      p_organization_id: ctx.organization_id,
    })
    .then(({ error }) => {
      if (error) console.error("[lead.create] emit_event failed", error.message);
    });

  await audit({
    action: "lead.created",
    actorUserId: a.actorUserId,
    organizationId: ctx.organization_id,
    resourceType: "crm_lead",
    resourceId: (lead as { id: string }).id,
    requestId: ctx.requestId,
    metadata: {
      ...a.metadataActor,
      pipeline_id: (lead as { pipeline_id: string }).pipeline_id,
      stage_id: (lead as { stage_id: string }).stage_id,
      title: (lead as { title: string }).title,
    },
  });

  return ocultarProvaMetaNaResposta(lead as Record<string, unknown>);
}

// ---------------------------------------------------------------------------
// update
// ---------------------------------------------------------------------------

export async function updateLeadHandler(
  supabase: SB,
  ctx: HandlerCtx,
  leadId: string,
  input: UpdateLeadInput,
  options: { manterForaDaLista?: boolean } = {},
): Promise<Record<string, unknown>> {
  // `*`, not an explicit list, ON PURPOSE: `camposAlterados` compares the patch
  // against this, and a fixed list would compare every NEW patch field against
  // `undefined` and mark it changed on every edit — the same bug
  // this select fixes would return through another path six months from now.
  // ⚠️ Same reason as `getLeadHandler`: MCP uses a service-role client and
  // RLS doesn't apply. Without this filter, an agent from one organization could REWRITE
  // another's deal — the cross-tenant test proved the write by comparing the
  // title afterward. Worse: the audit was recorded under `existing.organization_id`,
  // that is, in the VICTIM's log.
  const { data: existing, error: selErr } = await supabase
    .from("crm_leads")
    .select("*")
    .eq("organization_id", ctx.organization_id)
    .eq("id", leadId)
    .maybeSingle();

  if (selErr) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, selErr.message);
  }
  if (!existing) {
    throw new ApiError(
      404,
      "not_found",
      undefined,
      ctx.requestId,
      traduzir("Lead not found.", ctx.idioma ?? "en"),
    );
  }

  // ── DEFAULT (#2730) — SAME rule as creation, during EDIT ─────────────────
  //
  // The pipeline belongs to this DEAL (the row is already in hand), and validation uses
  // the DIFF from stored values (`camposQueMudaram`, also used for audit): the
  // record page submits the ENTIRE form on every
  // save (#2814), and checking every field would reject a save because of a field the
  // person never touched — the measured case of a field hidden by `mostrar_quando`.
  // `negocio` scope (#2852): a CONTACT field's value lives in
  // `contacts.custom_fields`, and its default is checked on the contact record.
  // `settingsDoFunil` fails open: unreadable pipeline = empty list = save as today.
  //
  // The variable lives OUTSIDE the block because the mileage review (#4376), at the
  // end of this handler, needs the same `settings` — the pipeline that defines the rule
  // also defines the fields. Reading twice would add a query
  // per PATCH, and the second read could see a different pipeline version.
  let editSettings: unknown;
  if (input.custom_fields && Object.keys(input.custom_fields).length > 0) {
    const changedFields = camposQueMudaram(
      input.custom_fields,
      (existing as { custom_fields?: unknown }).custom_fields,
    );
    if (Object.keys(changedFields).length > 0) {
      editSettings = await settingsDoFunil(supabase, existing.pipeline_id);
      // ── OPTION (#3508) — same rule as creation, on the SAME slice ──────────
      //
      // Only changed values are checked (see above), and a match becomes the option's
      // `value`. A non-match: 422 here, or `manterForaDaLista` during
      // capture. It runs BEFORE the default rule because that rule must check the value that
      // will be stored, not the text received.
      const { mudados } = canonizaOpcoesDoFunil(editSettings, changedFields, ctx, options);
      if (Object.keys(mudados).length > 0) {
        input = { ...input, custom_fields: { ...input.custom_fields, ...mudados } };
      }
      const refusals = recusasDePadrao(
        defsDoPadraoDoFunil(editSettings, "negocio"),
        // The canonical `value` already applied is what the next rule reads.
        camposQueMudaram(input.custom_fields, (existing as { custom_fields?: unknown }).custom_fields),
        testaComPrazo,
      );
      if (refusals.length > 0) throw erroDePadrao(refusals, ctx.requestId, ctx.idioma);
    }
  }

  // Resending the lead's existing contact does not link a new contact.
  if (input.contact_id && input.contact_id !== existing.contact_id) {
    await contactFromOrgOrThrow(supabase, ctx, input.contact_id);
  }
  // ...but the EFFECTIVE contact (changed or retained) can't be personal: without
  // this line, marking it personal after the deal was opened would let the edit through
  // a door that was already open (spec 21, step 12).
  await refusePersonalWrite(
    supabase,
    ctx,
    (input.contact_id ?? (existing as { contact_id?: string | null }).contact_id) as
      | string
      | null
      | undefined,
  );

  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (input.title !== undefined) patch.title = input.title;
  if (input.description !== undefined) patch.description = input.description;
  if (input.contact_id !== undefined) patch.contact_id = input.contact_id;
  if (input.value_cents !== undefined) patch.value_cents = input.value_cents;
  // RECURRING FIELDS ARE TOUCHED ONLY when the request mentions them (slice 1 of #3602):
  // a title-only PATCH that wrote `null` to all three would silently erase the deal's
  // monthly amount. And when touched, write the CONSISTENT TRIO — sending only
  // `recurring_months` would leave a duration without a monthly amount in the database.
  if (mencionaRecorrencia(input)) {
    // A missing key uses the value the row ALREADY has: MCP and REST send only what
    // changed, and "duration is now 24" must not erase the stored monthly amount.
    const current = existing as RecorrenciaNoPatch;
    const valueOf = <K extends keyof RecorrenciaNoPatch>(k: K) =>
      input[k] !== undefined ? input[k] : current[k];
    Object.assign(
      patch,
      recorrenciaParaGravar({
        recurring_value_cents: valueOf("recurring_value_cents"),
        recurring_period: valueOf("recurring_period"),
        recurring_months: valueOf("recurring_months"),
      }),
    );
  }
  if (input.currency !== undefined) patch.currency = input.currency;
  // Deal owner (0070): rule in lib/leads/owner-patch.ts, shared
  // by create, bulk, and MCP. owner_kind is DERIVED — never read from the body.
  const ownerPatch = await ownerPatchOrThrow(
    supabase,
    ctx,
    input,
    (existing.owner_user_id as string | null) ?? null,
  );
  if (ownerPatch) {
    Object.assign(patch, ownerPatch);
    if (ownerPatch.owner_user_id !== null || ownerPatch.owner_agent_id !== null) {
      patch.assigned_at = new Date().toISOString();
    }
  }
  if (input.expected_close_date !== undefined) {
    patch.expected_close_date = input.expected_close_date;
  }
  if (input.tags !== undefined) patch.tags = input.tags;
  // ⛔ `custom_fields` is NOT INCLUDED in `patch`; that omission is the fix.
  //
  // This used to be `patch.custom_fields = { ...prev, ...input.custom_fields }`, with
  // `prev` coming from the SELECT above. Two simultaneous writes with DIFFERENT keys
  // would lose one: the second read `prev` before the first write and
  // overwrote the entire column with the old version plus its own key. No
  // error, no log; the data disappears.
  //
  // PostgREST can't express `custom_fields = custom_fields || $1` — it can only
  // send a ready-made value, which is exactly the value calculated from the stale
  // read. So the merge moved to where the row lock exists: migration
  // 0502 (`fn_lead_anotar_campos`), called RIGHT AFTER the `update` below.
  //
  // ⚠️ WHY AFTER, NOT BEFORE: the `update` proves the lead exists and
  // belongs to this organization (the 404). Annotating first would write a field on a
  // lead the request is about to reject.
  //
  // Audit compares the LOCAL merge (see `camposDaAuditoria` below),
  // only to tell whether this request changed any field. It is never
  // stored.

  // The filter is applied HERE TOO, not only in the SELECT above: there is a window
  // between reading and writing, and a defense that depends on a prior read is a defense
  // that disappears when someone reorders the code.
  const tagServiceOrigin = input.tags !== undefined
    ? ctx.serviceOrigin ?? await observeServiceOrigin(createAdminClient(), ctx.organization_id, input.contact_id ?? existing.contact_id)
    : null;
  await guardServiceEffect();
  // Doc 301 = B: changing the owner emits `lead.assigned` via the TRIGGER, and the
  // trigger sees the assisted-mode mark only through the header (`escritaComMarca`).
  const { data: updated, error: updErr } = await writeWithMarker(
    supabase
      .from("crm_leads")
      .update(patch)
      .eq("organization_id", ctx.organization_id)
      .eq("id", leadId)
      .select(LEAD_COLS),
    ctx.actor,
  ).maybeSingle();

  const recusaNoUpdate = refuseDatabaseGuard(ctx, updErr);
  if (recusaNoUpdate) throw recusaNoUpdate;
  if (updErr) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, updErr.message);
  }
  if (!updated) {
    throw new ApiError(
      404,
      "not_found",
      undefined,
      ctx.requestId,
      traduzir("Lead not found.", ctx.idioma ?? "en"),
    );
  }

  // ATOMIC MERGE. `updated` has already proven the lead exists and belongs to the organization,
  // and `ctx.organization_id` comes from a trusted source — never the body. The function
  // runs with the service key (the only one with EXECUTE), so the organization filter
  // is the `p_org` argument.
  if (input.custom_fields !== undefined) {
    const { data: mesclados, error: annotateError } = await createAdminClient().rpc(
      "fn_lead_anotar_campos",
      { p_org: ctx.organization_id, p_lead: leadId, p_campos: input.custom_fields },
    );
    if (annotateError) {
      throw new ApiError(500, "internal_error", undefined, ctx.requestId, annotateError.message);
    }
    // The response is what EXISTS in the database, not what this request sent: under
    // concurrency those differ, and the database value wins.
    const mergedFields = (mesclados as Record<string, unknown> | null) ?? {};
    (updated as Record<string, unknown>).custom_fields = mergedFields;

    // ── MILEAGE-BASED SERVICE REVIEW (#4376) ───────────────────────────────
    //
    // The mileage received on the card (UI, API, MCP, inbound webhook) becomes the
    // EXPECTED DATE of the next service review, stored by the same `fn_lead_anotar_campos`
    // — and the `lead.date_field_due` trigger (#989) rearms automatically because its
    // firing key includes the date value (#1540).
    //
    // Runs AFTER mileage is written, and only when the pipeline declared the rule
    // (`pipelines.settings.revisao_por_km`) AND the installation enabled the
    // optional `revisao_por_km` module — the gate lives inside the module
    // (`lib/revisao-por-km/no-card.ts`), not here. The calculation itself is in
    // `lib/revisao-por-km/conta.ts`; this is only the entry point, in the organization's timezone.
    // Failure here does NOT fail PATCH: mileage is already stored, and the projection is
    // a consequence — the log records that it didn't happen.
    if (editSettings !== undefined) {
      try {
        const storeSettings =
          editSettings !== null && typeof editSettings === "object" && !Array.isArray(editSettings)
            ? (editSettings as Record<string, unknown>)
            : null;
        const armacao = await armarProximaRevisaoNoCard({
          settings: storeSettings,
          camposAnteriores:
            existing.custom_fields &&
            typeof existing.custom_fields === "object" &&
            !Array.isArray(existing.custom_fields)
              ? (existing.custom_fields as Record<string, unknown>)
              : {},
          campos: mergedFields,
          portas: {
            fusoDaOrganizacao: async () => {
              const { data } = await createAdminClient()
                .from("organizations")
                .select("timezone")
                .eq("id", ctx.organization_id)
                .maybeSingle();
              return (data as { timezone?: string | null } | null)?.timezone ?? null;
            },
            gravarCampos: async (fields) => {
              const { data, error } = await createAdminClient().rpc("fn_lead_anotar_campos", {
                p_org: ctx.organization_id,
                p_lead: leadId,
                p_campos: fields,
              });
              if (error) return false;
              return data !== null && data !== undefined;
            },
          },
        });
        if (armacao.status === "falhou") {
          logger.warn("[leads.update] revisão por km não foi armada", {
            organization_id: ctx.organization_id,
            lead_id: leadId,
            motivo: armacao.motivo,
            detalhe: armacao.detalhe,
          });
        }
      } catch (error) {
        logger.warn("[leads.update] revisão por km falhou", {
          organization_id: ctx.organization_id,
          lead_id: leadId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  const a = actorAuditPayload(ctx.actor);
  // WHAT CHANGED, not what was sent: the record form submits the entire form
  // on every save, so `Object.keys(input)` reported five fields
  // when the person changed one. Details in lib/leads/campos-alterados.ts.
  //
  // `custom_fields` is handled separately because it didn't go through `patch`:
  // the database performs the merge. Without this line, annotating a pipeline field would leave no trace in
  // the audit or timeline — invisible is worse than wrong. The question is the
  // same as before ("did this request change any field?"), answered against what THIS
  // request read (`existing`), not what a concurrent write
  // stored: otherwise the other person's key would appear as mine.
  // ⛔ `patch` is NOT modified: it was already sent to the database, and changing it afterward
  // would confuse "what I requested" with "what was stored."
  const auditFields: Record<string, unknown> = { ...patch };
  if (input.custom_fields !== undefined) {
    const previousValues =
      existing.custom_fields && typeof existing.custom_fields === "object" && !Array.isArray(existing.custom_fields)
        ? (existing.custom_fields as Record<string, unknown>)
        : {};
    auditFields.custom_fields = { ...previousValues, ...input.custom_fields };
  }
  const fields = camposAlterados(auditFields, existing as Record<string, unknown>);

  // HUMAN EDITS ENTER THE TIMELINE (wave 6). Before this, changing a field
  // was invisible: AI edits left a trail and human edits didn't — half of the continuity
  // sold as continuity, and the record showed only half the lead's life.
  //
  // `reason` carries WHICH fields changed because "data changed" alone doesn't change
  // what anyone does next; knowing the VALUE changed differs from knowing its description changed.
  // The names are in Portuguese — what a person reads
  // must not be column vocabulary.
  // Saving without changes IS NOT an event. Without this guard, opening the
  // record and clicking Save would create "Deal data changed" with an empty list —
  // noise in the timeline, exactly the surface that promises to tell the
  // deal's story.
  const editActivity = fields.length === 0 ? { ok: true as const } : await emitLeadActivity(supabase, {
    organizationId: existing.organization_id,
    leadId,
    contactId: (updated as { contact_id?: string | null }).contact_id ?? null,
    type: "lead_edited",
    sourceModule: "crm",
    sourceId: leadId,
    actor: ctx.actor,
    // ⚠️ THE REASON NAMES FIELDS, NEVER VALUES. If you came here to
    // make the timeline "more informative" by adding before-and-after values — stop: in
    // this product the TITLE IS THE CUSTOMER'S NAME ("Carlos — Clínica Vida Odonto"), and
    // `custom_fields` is arbitrary tenant data with no known limit. The
    // reason is RENDERED ON SCREEN and included in captures, exports, and support tickets;
    // §9 prohibits adding PII to logs, reasons, or evidence.
    //
    // TITLE, DESCRIPTION, TAG, AND `custom_fields` VALUES are NOT
    // stored anywhere — neither here nor in `api_audit_log`. Putting that
    // PII there would fall outside the protection: audit is append-only
    // (migration 0258) and LGPD anonymization (`lib/lgpd/cascata.ts`) doesn't
    // rewrite it — the cascade only inserts the `lgpd.redact_executed` row
    // (migration 0019, step 8). The only remaining cleanup is retention purge (L-10:
    // 5 years, migration 0167).
    //
    // BEFORE-AND-AFTER OF ONLY THE TYPED FIELDS WITHOUT PII goes to the audit since
    // #1755: `value_cents`, `currency`, `owner_user_id`, `owner_agent_id`, and
    // `expected_close_date`, using the allowlist in `lib/leads/valores-audit.ts`
    // — the same `{ antes, depois }` pair already written by `ai.budget_limit_changed`
    // and the from/to values recorded by `lead.moved` in
    // `from_stage_id`/`to_stage_id`.
    //
    // DON'T confuse this with the expired-authorization activity (wave 4), which deliberately
    // shows before-and-after: there the text is the proposal written by the AGENT ITSELF,
    // generated by a machine. The text's origin determines the rule, not its wording.
    reason: `Alterou ${listaLegivel(fields)}`,
    payload: { fields },
  });
  if (!editActivity.ok) {
    // Trace of a mutation that already happened: fail LOW, but count it (see
    // lib/leads/activity-write-failure.ts).
    await registraFalhaDeAtividade(supabase, {
      organizationId: existing.organization_id,
      leadId,
      tipo: "lead_edited",
      origem: "leads/_handler.updateLeadHandler",
      erro: editActivity.error,
      requestId: ctx.requestId,
    });
  }

  // The same guard as the timeline, now also on the event bus: since #1749,
  // `lead.updated` triggers automation, and clicking Save without changes
  // would fire every "when a deal changes" rule unconditionally.
  if (fields.length > 0) {
    await supabase
      .rpc("emit_event", {
        p_event_type: "lead.updated",
        p_entity_kind: "crm_lead",
        p_entity_id: leadId,
        p_payload: { fields },
        p_metadata: { request_id: ctx.requestId, ...a.metadataActor },
        p_organization_id: existing.organization_id,
      })
      .then(({ error }) => {
        if (error) console.error("[lead.update] emit_event failed", error.message);
      });
  }

  if (input.tags !== undefined) {
    const prevTags: string[] = (existing as { tags?: string[] }).tags ?? [];
    const addedTags = input.tags.filter((t) => !prevTags.includes(t));
    if (addedTags.length) {
      await createAdminClient()
        .rpc("emit_event", {
          p_event_type: "lead.tag_added",
          p_entity_kind: "crm_lead",
          p_entity_id: leadId,
          p_payload: { added_tags: addedTags, tags: input.tags, service_origin: tagServiceOrigin },
          p_metadata: { request_id: ctx.requestId, ...a.metadataActor },
          p_organization_id: existing.organization_id,
        })
        .then(({ error }) => {
          if (error) console.error("[lead.update] emit_event failed", error.message);
        });
    }
  }

  // ── THE FINAL READ COMES AFTER THE FINAL WRITE (issue #916) ────────────────
  //
  // Same bug as `moveLeadHandler`, in the record PATCH: `updated` is the
  // UPDATE return value, and the `lead_edited` activity written above is on the
  // positive list in `fn_update_last_activity_at` (`supabase/baseline.sql`) — the trigger
  // runs `update crm_leads` in a LATER transaction, and `fn_set_updated_at` changes
  // `updated_at` again. Returning `updated` gave the board a timestamp
  // invalidated by the edit itself: `useEditLead` caches it, and the
  // next drag returned 409 despite the client-side fix.
  const { data: fresh } = await supabase
    .from("crm_leads")
    .select(LEAD_COLS)
    .eq("organization_id", ctx.organization_id)
    .eq("id", leadId)
    .maybeSingle();

  // BEFORE AND AFTER FOR TYPED FIELDS, NOT TEXT (issue #1755).
  //
  // The allowlist is in lib/leads/valores-audit.ts, alongside the explanation
  // for why it's an allowlist (append-only audit that the LGPD cascade doesn't rewrite).
  // Title, description, tags, and `custom_fields` are excluded by design —
  // `fields`, containing the NAMES, still records that they changed.
  const values = valoresAntesDepois(
    auditFields,
    existing as Record<string, unknown>,
    fields,
  );

  await audit({
    action: "lead.updated",
    actorUserId: a.actorUserId,
    organizationId: existing.organization_id,
    resourceType: "crm_lead",
    resourceId: leadId,
    requestId: ctx.requestId,
    metadata: {
      ...a.metadataActor,
      fields,
      // Omitted when empty: an unchanged text-only edit stores the same row.
      ...(Object.keys(values).length > 0 ? { valores: values } : {}),
    },
  });

  return ocultarProvaMetaNaResposta((fresh ?? updated) as Record<string, unknown>);
}

// ---------------------------------------------------------------------------
// move (within the same pipeline) — extracted for reuse by MCP (S-13.04)
// ---------------------------------------------------------------------------

export interface MoveLeadAdminInput {
  to_stage_id: string;
  /** Optional fractional position. Without it: another stage enters at the TOP (min − 1000, #3461); the same stage goes to the end (max + 1000). */
  position_in_stage?: number;
  reason?: string;
  /**
   * Loss reason when the destination stage is a loss stage (issue #917).
   *
   * ⚠️ This is NOT the same as the `reason` above, which is why there are two fields: `reason` is the
   * human note added to the timeline ("customer thought it was expensive"), free text; this is
   * `crm_leads.lost_reason`, which the database validates against the pipeline vocabulary
   * (canonical + `settings.lost_reasons` for the pipeline). A free-text value here
   * is not rejected by this function — the trigger rejects it, and the route returns the
   * business-rule rejection (`recusaDeMotivoDaPerdaPeloBanco`). Whether to
   * require it is decided by `lib/leads/motivo-da-perda.ts`, same as other paths.
   */
  lost_reason?: string | null;
  /**
   * The win reason when the destination stage closes the deal as won
   * (issue #1536) — counterpart to `lost_reason`, same write discipline.
   */
  won_reason?: string | null;
}

export async function moveLeadHandler(
  supabase: SB,
  ctx: HandlerCtx,
  leadId: string,
  input: MoveLeadAdminInput,
): Promise<Record<string, unknown>> {
  const { data: lead, error: selErr } = await supabase
    .from("crm_leads")
    .select("*")
    .eq("id", leadId)
    .maybeSingle();

  if (selErr) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, selErr.message);
  }
  if (!lead || lead.organization_id !== ctx.organization_id) {
    throw new ApiError(
      404,
      "not_found",
      undefined,
      ctx.requestId,
      traduzir("Lead not found.", ctx.idioma ?? "en"),
    );
  }
  // Moving a personal-contact deal is a write outside the operation (spec 21, step 12).
  await refusePersonalWrite(
    supabase,
    ctx,
    (lead as { contact_id?: string | null }).contact_id,
  );

  const { data: stage, error: stageErr } = await supabase
    .from("crm_stages")
    .select("id, pipeline_id, organization_id, name, is_lost, is_won")
    .eq("id", input.to_stage_id)
    .maybeSingle();
  if (stageErr) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, stageErr.message);
  }
  if (!stage || stage.organization_id !== ctx.organization_id) {
    throw new ApiError(
      404,
      "not_found",
      undefined,
      ctx.requestId,
      traduzir("Stage not found.", ctx.idioma ?? "en"),
    );
  }
  if (stage.pipeline_id !== lead.pipeline_id) {
    throw new ApiError(
      422,
      "pipeline_immutable_use_clone",
      { use: "/api/v1/leads/{id}/clone" },
      ctx.requestId,
      traduzir(RECUSA_DE_TROCA_DE_FUNIL, ctx.idioma ?? "en"),
    );
  }

  // ── RESUME AS A NEW DEAL (issue #1538) ────────────────────────────────────
  //
  // This handler writes stages for EVERY client other than the board: AI,
  // batch (`create_or_move_lead`), automations, and the MCP tool
  // `crm_move_lead_stage`. None may reopen a closed deal in a
  // `novo_negocio` pipeline — same question and SAME function as the drag route,
  // because duplicating a rule is how bugs begin.
  // Runs BEFORE required-field validation, as in drag: a closed deal that cannot reopen
  // has no destination-stage fields to request.
  const settings = await settingsDoFunil(supabase, lead.pipeline_id);
  {
    const recusa = recusaReabertura({
      modo: modoDeReabertura(settings),
      statusAtual: (lead as { status?: string }).status,
      etapaDestino: stage,
      idioma: ctx.idioma,
    });
    if (recusa) {
      throw new ApiError(
        409,
        recusa.codigo,
        { use: "/api/v1/leads/{id}/retomar", lead_id: leadId },
        ctx.requestId,
        recusa.mensagem,
      );
    }
  }

  let position = input.position_in_stage;
  if (position === undefined) {
    // ── NO POSITION: ENTRY GOES TO THE TOP (issue #3461, item 1) ─────────
    //
    // This is the path that moves a stage WITHOUT going through the board — the MCP tool
    // `crm_move_lead_stage`, the `create_or_move_lead` action, and the agent's stage mirror.
    // It used to be `MAX + 1000` (bottom of the column), which is why the conversation
    // transferred from the Inbox appeared last. Now the DESTINATION stage determines the
    // first card, and the incoming card goes above it.
    //
    // The SAME STAGE is deliberately excluded: moving a card where it already is
    // is a reorder with no destination — there's no "arrival" to honor, and sending it to the
    // top would turn a reorder into "jump to the beginning." It stays at the
    // bottom, as before.
    const alreadySameStage = stage.id === lead.stage_id;
    const { data: ponta } = await supabase
      .from("crm_leads")
      .select("position_in_stage")
      .eq("stage_id", input.to_stage_id)
      .order("position_in_stage", { ascending: alreadySameStage ? false : true })
      .limit(1)
      .maybeSingle();
    const edgeValue = ponta?.position_in_stage == null ? null : Number(ponta.position_in_stage);
    position = alreadySameStage
      ? edgeValue == null
        ? 1000
        : edgeValue + 1000
      : posicaoDeEntradaNaEtapa(edgeValue);
  }

  // ── SAME STAGE IS A REORDER, NOT AN ENTRY ──────────────────────────────────
  //
  // A deal already IN the destination stage is not ENTERING it: moving it where
  // it already is only changes its position. The board route compares the destination with
  // `lead.stage_id` before validation and skips validation for that reason; here the comparison
  // was missing, and this handler writes stages for everything that is NOT the board (the
  // MCP `crm_move_lead_stage` and `create_or_move_lead` action) — reordering in a
  // required-field column returned the missing-fields message and execution appeared
  // as failed in the Activity tab.
  //
  // Keep this outside the rule: `campos-exigidos.ts` doesn't need to know what
  // "same stage" means — only the caller, which reads current and destination stages, knows.
  const sameStage = stage.id === lead.stage_id;

  // ── REQUIRED FIELDS (issue #1536) ─────────────────────────────────────────
  //
  // This handler writes stages for ALL clients other than the board
  // (MCP `crm_move_lead_stage`, automation actions), so it uses the SAME rule as
  // drag, decided by the SAME function: missing fields produce a 422 with
  // `details.faltando`, and the MCP tool returns the message to the model — which asks
  // the customer or hands off to a human instead of moving silently.
  const fieldVerdict = sameStage
    ? { faltando: [] }
    : validaCamposExigidos({
        lead: lead as Record<string, unknown>,
        settingsDoFunil: settings,
        camposComAnexo: await camposComAnexo(supabase, settings, ctx.organization_id, leadId),
        destino: {
          stageId: stage.id,
          desfecho: stage.is_won ? "won" : stage.is_lost ? "lost" : null,
        },
        motivoDeGanho: input.won_reason ?? null,
      });
  if (fieldVerdict.faltando.length > 0) {
    const recusa = recusaDeCamposObrigatorios(fieldVerdict.faltando, ctx.idioma);
    throw new ApiError(
      422,
      recusa.codigo,
      { faltando: fieldVerdict.faltando },
      ctx.requestId,
      recusa.mensagem,
    );
  }
  if (stage.is_won) {
    const winRefusal = recusaDeMotivoDoGanho({
      motivo: input.won_reason,
      settingsDoFunil: settings,
      idioma: ctx.idioma,
    });
    if (winRefusal) {
      throw new ApiError(422, winRefusal.codigo, undefined, ctx.requestId, winRefusal.mensagem);
    }
  }

  // ── LOSS REASON (issue #917) ──────────────────────────────────────────────
  //
  // This handler writes stages for ALL clients other than the board
  // (MCP `crm_move_lead_stage`, automation actions), and uses the same rule as
  // drag: a loss stage requires a reason, and the reason is saved in the same write.
  const verdict = decideMotivoDaPerda({
    etapaDeDestino: stage,
    motivo: input.lost_reason,
    motivoAtual: (lead as { lost_reason?: string | null }).lost_reason ?? null,
    idioma: ctx.idioma,
  });
  if (!verdict.ok) {
    throw new ApiError(422, verdict.codigo, undefined, ctx.requestId, verdict.mensagem);
  }

  const serviceOrigin = ctx.serviceOrigin ?? await observeServiceOrigin(createAdminClient(), ctx.organization_id, lead.contact_id);
  const nowIso = new Date().toISOString();
  await guardServiceEffect();
  // Doc 301 = B: won/lost stages emit `lead.won`/`lead.lost` via the TRIGGER,
  // and the trigger sees the assisted-mode mark only in the header (`escritaComMarca`).
  const { data: updated, error: updErr } = await writeWithMarker(
    supabase
      .from("crm_leads")
      .update({
        stage_id: input.to_stage_id,
        position_in_stage: position,
        updated_at: nowIso,
        ...verdict.patch,
        ...(stage.is_won && input.won_reason?.trim()
          ? { won_reason: input.won_reason.trim() }
          : {}),
      })
      .eq("id", leadId)
      .eq("updated_at", lead.updated_at)
      .select("*"),
    ctx.actor,
  ).maybeSingle();

  if (updErr) {
    // Safety net (#917), same as the drag route: a database rejection for
    // missing loss reason becomes a business-rule rejection, never a 500.
    const recusa = recusaDeMotivoDaPerdaPeloBanco(updErr, ctx.idioma);
    if (recusa) {
      throw new ApiError(422, recusa.codigo, undefined, ctx.requestId, recusa.mensagem);
    }
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, updErr.message);
  }
  if (!updated) {
    throw new ApiError(
      409,
      "lead_stage_changed_concurrent",
      undefined,
      ctx.requestId,
      traduzir("Lead was modified concurrently.", ctx.idioma ?? "en"),
    );
  }

  // ── CLOSE-OUT FINANCE (#3602, slices 3 and 4) ─────────────────────────────
  //
  // Winning with `recurring_value_cents` set creates the monthly revenue template
  // (`recurring_entries`) linked to this deal; losing deactivates its template.
  // Otherwise, the card's recurrence was just a number on screen: the cron that
  // generates receivables never knew about it, and sellers of "setup +
  // monthly fee" kept entering the monthly amount by hand — until they forgot.
  //
  // ── Why HERE, not in the board route ─────────────────────────────────────
  //
  // This handler writes stages for everything that is NOT a drag (MCP
  // `crm_move_lead_stage`, automation actions, batch, AI). Drag and the
  // Win button have their own routes and converge on the same `status = 'won'`; this slice
  // creates the template here, while drag is outside this wave, as declared in the PR
  // (it's the next slice, alongside the per-pipeline flag).
  //
  // ── Why an admin client ───────────────────────────────────────────────────
  //
  // `recurring_entries` belongs to the finance module, and its write policy
  // requires `manager` in the organization: an AI agent moving the card doesn't have
  // that role, but it DOES have permission to close the deal. Same design as the
  // `lead.won` consumer (`comanda-do-ganho.handler.ts`). Organization isolation
  // doesn't come from RLS here: it comes from the deal's OWN `organization_id`,
  // supplied to both functions (and proven by
  // `tests/invariants/recorrencia-do-negocio.test.ts`).
  //
  // ── Fail LOW ──────────────────────────────────────────────────────────────
  //
  // The card has already moved. A finance record that wasn't created becomes a log and a template
  // someone can create manually; blocking the deal close over it would be worse.
  // This isn't silent: every error outcome is logged with the request via `console.error`.
  if (!sameStage && (stage.is_won || stage.is_lost)) {
    const finance = createAdminClient();
    try {
      if (stage.is_won) {
        const recurringValue =
          (lead as { recurring_value_cents?: number | string | null }).recurring_value_cents ?? null;
        // With no declared amount there is no monthly revenue: it never reaches the database (the
        // common path is a one-time-value win).
        if (recurringValue !== null) {
          const outcome = await recorrenciaDoNegocio(finance, {
            organizationId: lead.organization_id,
            leadId,
            pipelineId: lead.pipeline_id,
            valorCents: recurringValue,
            criadoEm: (lead as { created_at?: string | null }).created_at ?? null,
            meses: (lead as { recurring_months?: number | null }).recurring_months ?? null,
            userId: ctx.actor.type === "user" ? ctx.actor.id : null,
          });
          if (outcome.estado === "falhou") {
            console.error("[lead.move] recorrência do negócio falhou", {
              request_id: ctx.requestId,
              lead_id: leadId,
              erro: outcome.erro,
            });
          }
        }
      } else {
        const outcome = await desativaRecorrenciaDoNegocio(finance, {
          organizationId: lead.organization_id,
          leadId,
        });
        if (outcome.estado === "falhou") {
          console.error("[lead.move] desativação da recorrência falhou", {
            request_id: ctx.requestId,
            lead_id: leadId,
            erro: outcome.erro,
          });
        }
      }
    } catch (error) {
      console.error("[lead.move] financeiro do fecho lançou", {
        request_id: ctx.requestId,
        lead_id: leadId,
        erro: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const a = actorAuditPayload(ctx.actor);
  await createAdminClient()
    .rpc("emit_event", {
      p_event_type: "lead.stage_changed",
      p_entity_kind: "crm_lead",
      p_entity_id: leadId,
      p_payload: {
        service_origin: serviceOrigin,
        pipeline_id: lead.pipeline_id,
        from_stage_id: lead.stage_id,
        to_stage_id: input.to_stage_id,
        position_in_stage: position,
        // `updated` is the UPDATE's own return value, and `trg_crm_lead_close_on_stage`
        // runs BEFORE (baseline.sql): the `status` set by the trigger is already
        // here. Reading the final re-fetch would couple this event to that query's order.
        status: (updated as { status: string }).status,
      },
      p_metadata: { request_id: ctx.requestId, ...a.metadataActor },
      p_organization_id: lead.organization_id,
    })
    .then(({ error }) => {
      if (error) console.error("[lead.move] emit_event failed", error.message);
    });

  // Wave 3 (CORE 2): the stage change enters the lead lifecycle event bus.
  // It changes the deal's STATE — it passes the test "does this change what someone
  // does next?" The source stage name comes from crm_stages so the
  // reason is readable ("Moved from Evaluation to Proposal") instead of
  // two UUIDs.
  const { data: fromStage } = await supabase
    .from("crm_stages")
    .select("name")
    .eq("id", lead.stage_id)
    .maybeSingle();

  const activity = await emitLeadActivity(supabase, {
    organizationId: lead.organization_id,
    leadId,
    contactId: (lead as { contact_id: string | null }).contact_id,
    type: "stage_changed",
    sourceModule: "crm",
    sourceId: leadId,
    actor: ctx.actor,
    reason: input.reason
      ? `${stageChangeReason(fromStage?.name ?? null, stage.name)} — ${input.reason}`
      : stageChangeReason(fromStage?.name ?? null, stage.name),
    payload: {
      from_stage_id: lead.stage_id,
      to_stage_id: input.to_stage_id,
      pipeline_id: lead.pipeline_id,
    },
  });
  // ── THE FEEDBACK LOOP (spec 17, step 5) ────────────────────────────────────
  //
  // A human moving a card most recently moved by AI is the feedback that closes the
  // loop: without it, the product has a path but doesn't learn — AI makes the same mistake
  // tomorrow, someone corrects it again, forever and silently.
  //
  // Only for a HUMAN actor: AI reorganizing its own work is not a correction.
  if (ctx.actor.type === "user") {
    try {
      const { data: history } = await supabase
        .from("crm_lead_activities")
        .select("actor_kind, actor_agent_id, payload, performed_at")
        .eq("organization_id", lead.organization_id)
        .eq("lead_id", leadId)
        .eq("type", "stage_changed")
        .order("performed_at", { ascending: false })
        .limit(5);

      const previousValues = ((history ?? []) as Array<{
        actor_kind: string | null;
        actor_agent_id: string | null;
        payload: { from_stage_id?: string; to_stage_id?: string } | null;
        performed_at: string;
      }>)
        // The activity just emitted is present here: discarding it prevents
        // the movement from comparing itself to itself and being labeled a "correction."
        .filter((h) => h.performed_at < new Date(Date.now() - 500).toISOString())
        .map((h) => ({
          actorKind: h.actor_kind,
          fromStageId: h.payload?.from_stage_id ?? null,
          toStageId: h.payload?.to_stage_id ?? null,
          performedAt: h.performed_at,
          agentId: h.actor_agent_id,
        }));

      const verdict = ehCorrecaoDeMovimentoDaIa({
        anteriores: previousValues,
        deEtapa: lead.stage_id,
        paraEtapa: input.to_stage_id,
      });

      if (verdict.ehCorrecao) {
        await emitLeadActivity(supabase, {
          organizationId: lead.organization_id,
          leadId,
          contactId: (lead as { contact_id: string | null }).contact_id,
          type: "agent_move_corrected",
          sourceModule: "crm",
          sourceId: leadId,
          actor: ctx.actor,
          reason:
            verdict.tipo === "devolucao"
              ? "A person moved the deal back to where it was before the assistant"
              : "A person moved the deal to a different stage than the one the assistant chose",
          payload: {
            tipo: verdict.tipo,
            // The AI's stage is the aggregate's data: it appears in "the
            // assistant is sending people to X too early."
            etapa_da_ia: verdict.etapaDaIa,
            etapa_do_humano: verdict.etapaDoHumano,
            agent_id: verdict.agentId,
            pipeline_id: lead.pipeline_id,
          },
        });
      }
    } catch {
      // The loop NEVER blocks the move: the card has already moved, and the owner
      // must not lose the operation because learning measurement failed.
    }
  }

  if (!activity.ok) {
    // Fail LOW: the card has already moved; blocking would hold the deal hostage to the
    // timeline. But failing low means choosing not to block, not choosing not to
    // count — the lost trace becomes an event and an alert.
    await registraFalhaDeAtividade(supabase, {
      organizationId: lead.organization_id,
      leadId,
      tipo: "stage_changed",
      origem: "leads/_handler.moveLeadHandler",
      erro: activity.error,
      requestId: ctx.requestId,
    });
  }

  // ── THE FINAL READ COMES AFTER THE FINAL WRITE (issue #916) ────────────────
  //
  // Re-reading the lead BEFORE writing the activity returned an `updated_at` that the
  // request itself then invalidated: inserting `stage_changed` fires
  // `trg_update_last_activity_at`, whose positive list includes `stage_changed`
  // (baseline.sql), and its `update crm_leads` passes through `fn_set_updated_at`
  // (`new.updated_at := now()`, unconditionally). Anyone saving this response for
  // the next optimistic lock gets a 409 on the next action.
  //
  // This is the AI, batch, and automation path — sibling to
  // `app/api/v1/leads/[id]/move/route.ts`, where the same inversion was
  // fixed. `agent_move_corrected` is NOT on the positive list, but the
  // re-fetch happens after it too: correct ordering doesn't depend on which type
  // is on the list today.
  const { data: fresh } = await supabase
    .from("crm_leads")
    .select("*")
    .eq("id", leadId)
    .eq("organization_id", ctx.organization_id)
    .maybeSingle();
  const finalLead = (fresh ?? updated) as Record<string, unknown>;

  await audit({
    action: "lead.moved",
    actorUserId: a.actorUserId,
    organizationId: lead.organization_id,
    resourceType: "crm_lead",
    resourceId: leadId,
    requestId: ctx.requestId,
    metadata: {
      ...a.metadataActor,
      from_stage_id: lead.stage_id,
      to_stage_id: input.to_stage_id,
      position_in_stage: position,
      ...(input.reason ? { reason: input.reason } : {}),
    },
  });

  return ocultarProvaMetaNaResposta(finalLead);
}


export interface RetomarLeadInput {
  /**
   * The stage for the NEW attempt — the one the drag action tried to use. Without it, use
   * the pipeline's first open stage (same choice as clone without `stage_id`).
   */
  stage_id?: string;
}

/**
 * RESUME A LOST DEAL AS A NEW DEAL (issue #1538).
 *
 * This is the destination for the 409 `reabertura_cria_novo`: the closed deal is NOT
 * touched (its status and reason remain), and another lead is created in the SAME
 * pipeline, with the same contact, `source = "retomada"`, and
 * `retomado_de_lead_id` pointing to the original — the column (migration 0425) used
 * to derive "attempts until close." Creation goes through
 * `createLeadHandler`, so `lead.created`, audit, and timeline are the
 * SAME as for a new lead: a resumed deal is not a second-class lead.
 *
 * Serves the `POST /api/v1/leads/{id}/retomar` route and the MCP tool
 * `crm_retomar_lead` — two call sites, one path, like `/move` and
 * `moveLeadHandler`.
 *
 * Requires a CLOSED original (`reabertura_lead_aberto`): resuming an already
 * open deal would duplicate the card already on the board. Pipeline mode does NOT
 * apply here — in `mesmo_registro`, drag decides whether a closed deal reopens;
 * this path is for an intentional new attempt.
 */
export async function retomarLeadHandler(
  supabase: SB,
  ctx: HandlerCtx,
  leadId: string,
  input: RetomarLeadInput = {},
): Promise<Record<string, unknown>> {
  const idioma = ctx.idioma ?? "en";

  const { data: origem, error: selErr } = await supabase
    .from("crm_leads")
    .select("*")
    .eq("id", leadId)
    .maybeSingle();
  if (selErr) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, selErr.message);
  }
  if (!origem || origem.organization_id !== ctx.organization_id) {
    throw new ApiError(404, "not_found", undefined, ctx.requestId, traduzir("Lead not found.", idioma));
  }
  const origemTipada = origem as {
    id: string;
    pipeline_id: string;
    status: string;
    title: string;
    description?: string | null;
    contact_id?: string | null;
    value_cents?: number | null;
    recurring_value_cents?: number | null;
    recurring_period?: "monthly" | null;
    recurring_months?: number | null;
    currency?: string | null;
    owner_user_id?: string | null;
    owner_agent_id?: string | null;
    expected_close_date?: string | null;
    tags?: string[] | null;
    custom_fields?: Record<string, unknown> | null;
    lost_reason?: string | null;
  };
  // Resuming a personal contact would create a new deal outside the operation:
  // resumption is a write and is rejected like the others (spec 21, step 12).
  await refusePersonalWrite(supabase, ctx, origemTipada.contact_id);
  if (origemTipada.status === "open") {
    throw new ApiError(
      422,
      "reabertura_lead_aberto",
      { use: "/api/v1/leads/{id}/move" },
      ctx.requestId,
      traduzir(RECUSA_RETOMADA_LEAD_ABERTO, idioma),
    );
  }

  // IDEMPOTENCY: does the original already have an OPEN resumed deal? Return it —
  // repeating the action (double-click, MCP tool called again) must not open a
  // second deal for the same attempt. A resumed deal that's already closed doesn't count:
  // another attempt is legitimate.
  // ponytail: not atomic under concurrency (two simultaneous calls can still create two);
  // the upgrade is a partial unique index on
  // (retomado_de_lead_id) where status = 'open'.
  const { data: jaRetomado, error: jaErr } = await supabase
    .from("crm_leads")
    .select("*")
    .eq("organization_id", ctx.organization_id)
    .eq("retomado_de_lead_id", origemTipada.id)
    .eq("status", "open")
    .limit(1)
    .maybeSingle();
  if (jaErr) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, jaErr.message);
  }
  if (jaRetomado) return ocultarProvaMetaNaResposta(jaRetomado as Record<string, unknown>);

  const { data: pipeline, error: pipelineError } = await supabase
    .from("crm_pipelines")
    .select("settings")
    .eq("id", origemTipada.pipeline_id)
    .maybeSingle();
  if (pipelineError) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, pipelineError.message);
  }
  const settings = (pipeline as { settings?: unknown } | null)?.settings;

  // Stage for the new attempt: the caller's choice (if provided) or the first
  // open stage in the pipeline. One rejection covers both invalid cases —
  // a stage from ANOTHER pipeline, a closed stage, or an archived stage —
  // because the action is the same (choose another), and `stage_pipeline_mismatch` is
  // the code clone already returns for "unavailable."
  let stage: { id: string; is_won: boolean; is_lost: boolean; is_archived: boolean };
  if (input.stage_id) {
    const { data, error } = await supabase
      .from("crm_stages")
      .select("id, pipeline_id, is_won, is_lost, is_archived")
      .eq("organization_id", ctx.organization_id)
      .eq("id", input.stage_id)
      .maybeSingle();
    if (error) {
      throw new ApiError(500, "internal_error", undefined, ctx.requestId, error.message);
    }
    if (
      !data ||
      data.pipeline_id !== origemTipada.pipeline_id ||
      data.is_archived ||
      data.is_won ||
      data.is_lost
    ) {
      throw new ApiError(
        422,
        "stage_pipeline_mismatch",
        undefined,
        ctx.requestId,
        traduzir(RECUSA_RETOMADA_ETAPA_INDISPONIVEL, idioma),
      );
    }
    stage = data;
  } else {
    const { data, error } = await supabase
      .from("crm_stages")
      .select("id, pipeline_id, is_won, is_lost, is_archived")
      .eq("organization_id", ctx.organization_id)
      .eq("pipeline_id", origemTipada.pipeline_id)
      .eq("is_archived", false)
      .order("position", { ascending: true });
    if (error) {
      throw new ApiError(500, "internal_error", undefined, ctx.requestId, error.message);
    }
    const openStage = (data ?? []).find((e) => !e.is_won && !e.is_lost);
    if (!openStage) {
      throw new ApiError(
        422,
        "pipeline_without_initial_stage",
        undefined,
        ctx.requestId,
        traduzir(RECUSA_RETOMADA_SEM_ETAPA, idioma),
      );
    }
    stage = openStage;
  }

  const fields = camposCopiadosNaRetomada(settings);
  const copy = (field: string): boolean => (fields as readonly string[]).includes(field);

  const payload: CreateLeadInput & {
    custom_fields?: Record<string, unknown>;
    custom_fields_da_origem?: Record<string, unknown>;
    source_metadata?: Record<string, unknown>;
    retomado_de_lead_id?: string;
    dono_herdado?: boolean;
  } = {
    pipeline_id: origemTipada.pipeline_id,
    stage_id: stage.id,
    // Keep the original title: it comes from the UI resolver and is what the
    // operator recognizes on the board — "Automation lead" here would be a new card
    // with no name.
    title: origemTipada.title,
    contact_id: origemTipada.contact_id ?? null,
    source: "retomada",
    tags: copy("tags") ? origemTipada.tags ?? [] : [],
    custom_fields: copy("custom_fields") ? origemTipada.custom_fields ?? {} : {},
    custom_fields_da_origem: origemTipada.custom_fields ?? {},
    retomado_de_lead_id: origemTipada.id,
    // The column pointer is the chain; this record ALSO stores the original
    // outcome for the UI, because the column stores only the id.
    source_metadata: {
      retomada_de: {
        lead_id: origemTipada.id,
        status: origemTipada.status,
        lost_reason: origemTipada.lost_reason ?? null,
      },
    },
    ...(copy("description") ? { description: origemTipada.description ?? null } : {}),
    ...(copy("value_cents") ? { value_cents: origemTipada.value_cents ?? null } : {}),
    // RECURRING VALUE follows the one-time amount when resumption copies values
    // (slice 1 of #3602): resuming the deal with only the setup would create a
    // half-complete contract, and the monthly amount would disappear without an error.
    ...(copy("value_cents") && origemTipada.recurring_value_cents != null
      ? {
          recurring_value_cents: origemTipada.recurring_value_cents,
          recurring_period: origemTipada.recurring_period ?? "monthly",
          recurring_months: origemTipada.recurring_months ?? null,
        }
      : {}),
    ...(copy("currency") && origemTipada.currency ? { currency: origemTipada.currency } : {}),
    ...(copy("expected_close_date")
      ? { expected_close_date: origemTipada.expected_close_date ?? null }
      : {}),
    ...(copy("owner_user_id") && origemTipada.owner_user_id
      ? { owner_user_id: origemTipada.owner_user_id }
      : {}),
    ...(copy("owner_agent_id") && origemTipada.owner_agent_id
      ? { owner_agent_id: origemTipada.owner_agent_id }
      : {}),
    // The copied owner is INHERITED, as with clone: if they left the company, resumption
    // is created without an owner instead of returning 422.
    ...((copy("owner_user_id") && origemTipada.owner_user_id) ||
    (copy("owner_agent_id") && origemTipada.owner_agent_id)
      ? { dono_herdado: true }
      : {}),
  };

  // REQUIRED-FIELD RULE (issue #1536): resumption ENTERS a stage,
  // and a stage's requirements apply just as they do for drag. Only count what the
  // new deal will have — the fields copied from the original.
  //
  // THE FILE isn't checked (#2829, slice 2): resumption CREATES the deal
  // (`createLeadHandler` below), and the attachment belongs to the deal that has yet to
  // exist. Passing `semAnexosAinda` here makes this check the SAME as the writer — without it,
  // resumption returned 422 for a stage requiring a document, and the
  // `createLeadHandler` path (which skips the file, #3433) was
  // never reached. The requirement returns on the next move, batch operation, or close,
  // where `camposComAnexo` is actually checked.
  const fieldVerdict = validaCamposExigidos({
    lead: { custom_fields: payload.custom_fields ?? {} },
    settingsDoFunil: settings,
    destino: { stageId: stage.id, desfecho: null },
    motivoDeGanho: null,
    semAnexosAinda: true,
  });
  if (fieldVerdict.faltando.length > 0) {
    const recusa = recusaDeCamposObrigatorios(fieldVerdict.faltando, idioma);
    throw new ApiError(
      422,
      recusa.codigo,
      { faltando: fieldVerdict.faltando },
      ctx.requestId,
      recusa.mensagem,
    );
  }

  return createLeadHandler(supabase, ctx, payload);
}
