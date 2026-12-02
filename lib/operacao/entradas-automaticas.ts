
import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

import { ApiError } from "@/lib/api/types";
import type { Actor } from "@/lib/api/handlers/types";
import { audit } from "@/lib/audit";
import { autoriaDaMudanca } from "@/lib/operacao/autoria";
import type { WebhookFormField } from "@/lib/webhooks/formulario";

type SB = SupabaseClient;

export interface DepsDaOperacao {
  supabase: SB;
  organizationId: string;
  /** Resolvido de fonte confiável pelo chamador — nunca do body. */
  actor: Actor;
  requestId: string;
}

/** A fonte como ela sai para quem lê: sem o segredo, com o fato de haver um. */
export interface FonteVisivel {
  id: string;
  organization_id: string;
  name: string;
  is_active: boolean;
  authorize_ai_on_capture: boolean;

  update_existing_lead_on_capture: boolean;

  reuse_open_lead_on_capture: boolean;
  kind: string;
  path_token: string;
  default_pipeline_id: string;
  default_stage_id: string;
  redirect_to: string | null;
  field_map: Record<string, unknown>;
  form_fields: WebhookFormField[];
  last_received_at: string | null;
  has_secret: boolean;

  meta_page_id: string | null;

  meta_lead_retrieval: boolean;
  /**
   * O token de página EXISTE? O valor nunca sai daqui — é o mesmo contrato de
   * `has_secret`, pelo mesmo motivo: é credencial que lê leads de uma página.
   */
  has_meta_page_token: boolean;
  created_at: string;
  updated_at: string;
  last_change_actor_kind: string | null;
  last_change_at: string | null;
}


const COLUMNS =
  "id, organization_id, name, is_active, kind, path_token, default_pipeline_id, default_stage_id, " +
  "redirect_to, field_map, form_fields, last_received_at, secret_encrypted, created_at, updated_at, " +
  "last_change_actor_kind, last_change_at, authorize_ai_on_capture, update_existing_lead_on_capture, " +
  "reuse_open_lead_on_capture, meta_page_id, meta_lead_retrieval, meta_page_token_encrypted";

function withoutSecret(row: Record<string, unknown>): FonteVisivel {
  const { secret_encrypted, meta_page_token_encrypted: goal_page_token_encrypted, ...rest } = row;
  return {
    ...(rest as unknown as Omit<FonteVisivel, "has_secret" | "form_fields" | "has_meta_page_token">),
    form_fields: Array.isArray(rest.form_fields) ? (rest.form_fields as WebhookFormField[]) : [],
    has_secret: secret_encrypted !== null,
    // Dois segredos, dois fatos: o da fonte (assinatura da captação pública) e o

    has_meta_page_token: goal_page_token_encrypted !== null && goal_page_token_encrypted !== undefined,
  };
}

export async function listarEntradasAutomaticas(
  deps: DepsDaOperacao,
  opts: { apenasAtivas?: boolean } = {},
): Promise<FonteVisivel[]> {
  let q = deps.supabase
    .from("webhook_sources")
    .select(COLUMNS)
    .eq("organization_id", deps.organizationId)
    .order("created_at", { ascending: false });
  if (opts.apenasAtivas) q = q.eq("is_active", true);

  const { data, error } = await q;
  if (error) throw new ApiError(500, "internal_error", undefined, deps.requestId, error.message);
  return ((data ?? []) as unknown as Array<Record<string, unknown>>).map(withoutSecret);
}

/** A fonte desta organização, ou a recusa — `null` de outro tenant vira 404. */
async function sourceOfOrg(
  deps: DepsDaOperacao,
  id: string,
): Promise<{ id: string; name: string; path_token: string; is_active: boolean }> {
  const { data, error } = await deps.supabase
    .from("webhook_sources")
    .select("id, name, path_token, is_active")
    .eq("id", id)
    .eq("organization_id", deps.organizationId)
    .maybeSingle();
  if (error) throw new ApiError(500, "internal_error", undefined, deps.requestId, error.message);
  if (!data) {
    throw new ApiError(
      404,
      "not_found",
      undefined,
      deps.requestId,
      "That automatic contact input doesn't exist here.",
    );
  }
  return data as unknown as { id: string; name: string; path_token: string; is_active: boolean };
}

/** Recusa o funil/etapa que não é desta organização — ver o aviso no topo. */
async function destinationValid(
  deps: DepsDaOperacao,
  pipelineId: string,
  stageId: string,
): Promise<void> {
  const { data: pipeline, error: pipelineErr } = await deps.supabase
    .from("crm_pipelines")
    .select("id")
    .eq("id", pipelineId)
    .eq("organization_id", deps.organizationId)
    .maybeSingle();
  if (pipelineErr) {
    throw new ApiError(500, "internal_error", undefined, deps.requestId, pipelineErr.message);
  }
  if (!pipeline) {
    throw new ApiError(
      422,
      "unprocessable_entity",
      undefined,
      deps.requestId,
      "That pipeline doesn't exist here. Choose a pipeline from your company to receive the contacts.",
    );
  }

  const { data: stage, error: stageErr } = await deps.supabase
    .from("crm_stages")
    .select("id, is_archived")
    .eq("id", stageId)
    .eq("organization_id", deps.organizationId)
    .eq("pipeline_id", pipelineId)
    .maybeSingle();
  if (stageErr) {
    throw new ApiError(500, "internal_error", undefined, deps.requestId, stageErr.message);
  }
  if (!stage) {
    throw new ApiError(
      422,
      "unprocessable_entity",
      undefined,
      deps.requestId,
      "That stage doesn't belong to the chosen pipeline. Choose a stage from the same pipeline.",
    );
  }

  if ((stage as { is_archived: boolean }).is_archived) {
    throw new ApiError(
      422,
      "unprocessable_entity",
      undefined,
      deps.requestId,
      "That stage was archived and no longer appears on the board. Choose a stage in use.",
    );
  }
}

export interface NovaEntradaAutomatica {
  name: string;
  default_pipeline_id: string;
  default_stage_id: string;
  redirect_to?: string | null;
  field_map?: Record<string, string[]>;
  form_fields?: WebhookFormField[];
  /** Já CIFRADO pelo chamador. A operação nunca vê plaintext de segredo. */
  secret_encrypted?: string | null;
}

export async function criarEntradaAutomatica(
  deps: DepsDaOperacao,
  input: NovaEntradaAutomatica,
): Promise<FonteVisivel> {
  await destinationValid(deps, input.default_pipeline_id, input.default_stage_id);

  // `path_token` é a identidade PÚBLICA da URL de captação — mesmo papel que o
  // token de caminho que os adapters de canal já usam —, não um segredo forte. …
  const pathToken = randomBytes(24).toString("base64url");

  const { data: created, error } = await deps.supabase
    .from("webhook_sources")
    .insert({
      organization_id: deps.organizationId,
      created_by_user_id: deps.actor.type === "user" ? deps.actor.id : null,
      name: input.name,
      path_token: pathToken,
      secret_encrypted: input.secret_encrypted ?? null,
      default_pipeline_id: input.default_pipeline_id,
      default_stage_id: input.default_stage_id,
      field_map: input.field_map ?? {},
      form_fields: input.form_fields ?? [],
      redirect_to: input.redirect_to ?? null,
      ...autoriaDaMudanca(deps.actor),
    })
    .select(COLUMNS)
    .single();
  if (error || !created) {
    throw new ApiError(
      500,
      "internal_error",
      undefined,
      deps.requestId,
      error?.message ?? "webhook_source_insert_failed",
    );
  }

  await audit({
    action: "webhook.source_created",
    actorUserId: deps.actor.type === "user" ? deps.actor.id : null,
    organizationId: deps.organizationId,
    resourceType: "webhook_source",
    resourceId: (created as unknown as { id: string }).id,
    requestId: deps.requestId,
    metadata: { name: input.name, actor_type: deps.actor.type },
  });

  return withoutSecret(created as unknown as Record<string, unknown>);
}


export async function definirEntradaAtiva(
  deps: DepsDaOperacao,
  input: { id: string; ativa: boolean },
): Promise<FonteVisivel> {
  const before = await sourceOfOrg(deps, input.id);

  const { data: updated, error } = await deps.supabase
    .from("webhook_sources")
    .update({
      is_active: input.ativa,
      updated_at: new Date().toISOString(),
      ...autoriaDaMudanca(deps.actor),
    })
    .eq("id", input.id)
    .eq("organization_id", deps.organizationId)
    .select(COLUMNS)
    .single();
  if (error || !updated) {
    throw new ApiError(
      500,
      "internal_error",
      undefined,
      deps.requestId,
      error?.message ?? "webhook_source_update_failed",
    );
  }

  await audit({
    action: "webhook.source_updated",
    actorUserId: deps.actor.type === "user" ? deps.actor.id : null,
    organizationId: deps.organizationId,
    resourceType: "webhook_source",
    resourceId: input.id,
    requestId: deps.requestId,
    metadata: {
      is_active: input.ativa,
      de: before.is_active,
      name: before.name,
      actor_type: deps.actor.type,
    },
  });

  return withoutSecret(updated as unknown as Record<string, unknown>);
}

export interface RecebimentoDaEntrada {
  id: string;
  recebido_em: string;
  assinatura_valida: boolean | null;
  status: string | null;
  campos_recebidos: string[];
}


export async function recebimentosDaEntrada(
  deps: DepsDaOperacao,
  input: { id: string; limite: number },
): Promise<RecebimentoDaEntrada[]> {
  const source = await sourceOfOrg(deps, input.id);

  const { data, error } = await deps.supabase
    .from("webhook_events_log")
    .select("id, received_at, valid_signature, payload_parsed, status")
    .eq("webhook_path_token", source.path_token)
    .order("received_at", { ascending: false })
    .limit(input.limite);
  if (error) throw new ApiError(500, "internal_error", undefined, deps.requestId, error.message);

  return ((data ?? []) as unknown as Array<Record<string, unknown>>).map((e) => ({
    id: e.id as string,
    recebido_em: e.received_at as string,
    assinatura_valida: (e.valid_signature as boolean | null) ?? null,
    status: (e.status as string | null) ?? null,
    campos_recebidos: keysOf(e.payload_parsed),
  }));
}

function keysOf(payload: unknown): string[] {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return [];
  return Object.keys(payload as Record<string, unknown>);
}
