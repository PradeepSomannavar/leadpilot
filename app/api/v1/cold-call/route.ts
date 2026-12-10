import { requireSupportWrite } from "@/lib/impersonate/support";
/** GET /api/v1/cold-call — the organization's cold call pipeline, script, and queue. */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { contactName } from "@/lib/contacts/rotulo-do-contato";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import {
  pipelineConfig,
  COLD_CALL_STAGES,
  COLD_CALL_LOSS_REASONS,
  doNotCallReason,
  defaultScript,
  scriptSchema,
} from "@/lib/cold-call/regras";
import { ifColdCallDisabled } from "@/lib/cold-call/modulo";
import { idBatches } from "@/lib/kanban/selecao";
import { translate } from "@/lib/i18n/dicionario";
import { posicaoEntre, pipelineSlug } from "@/lib/pipelines/pipeline-editing";
import { createClient } from "@/lib/supabase/server";
import { readPipelines } from "../pipelines/_pipelines";

export const dynamic = "force-dynamic";

const COLD_CALL_PIPELINE_NAME = "Cold Call";
const QUEUE_LIMIT = 1000;

type Supabase = Awaited<ReturnType<typeof createClient>>;

/** `.in()` in batches that fit in the URL; any batch error is propagated. */
async function inBatches<T>(
  ids: readonly string[],
  query: (batch: string[]) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  // Workaround: batches run in parallel (up to 20 for a queue of 1000); run sequentially if the pool complains.
  const responses = await Promise.all(idBatches(ids).map(query));
  const rows: T[] = [];
  for (const { data, error } of responses) {
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
  }
  return rows;
}

async function findColdCallPipeline(supabase: Supabase, orgId: string) {
  const { data, error } = await supabase
    .from("crm_pipelines")
    .select("id, name, slug, description, position, is_default, settings")
    .eq("organization_id", orgId)
    .eq("is_archived", false);
  if (error) throw new Error(error.message);
  for (const pipeline of data ?? []) {
    const config = pipelineConfig(pipeline.settings);
    if (config) return { funil: pipeline, config };
  }
  return null;
}

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "crm_leads" });
  if (!authz.ok) return authz.response;
  const disabledResponse = await ifColdCallDisabled(requestId);
  if (disabledResponse) return disabledResponse;
  const orgId = authz.org.orgId;
  const supabase = await createClient();

  try {
    const found = await findColdCallPipeline(supabase, orgId);
    if (!found) return ok({ funil: null, roteiro: "", leads: [] }, { requestId });

    const [{ data: stages, error: stagesError }, { data: leads, error: leadsError }] = await Promise.all([
      supabase
        .from("crm_stages")
        .select("id, slug, name")
        .eq("organization_id", orgId)
        .eq("pipeline_id", found.funil.id),
      supabase
        .from("crm_leads")
        .select("id, title, description, tags, stage_id, contact_id, owner_user_id, created_at")
        .eq("organization_id", orgId)
        .eq("pipeline_id", found.funil.id)
        .eq("status", "open")
        .order("created_at")
        .limit(QUEUE_LIMIT),
    ]);
    if (stagesError) throw new Error(stagesError.message);
    if (leadsError) throw new Error(leadsError.message);

    const ids = (leads ?? []).map((l) => l.id);
    const contactIds = [...new Set((leads ?? []).map((l) => l.contact_id).filter((c): c is string => !!c))];
    // The ID list travels in the PostgREST URL, and Kong rejects it at around 187 IDs (414; see
    // app/api/v1/conversations/_handler.ts).
    const [contacts, tentativas, conversations] = await Promise.all([
      inBatches(contactIds, (batch) =>
        supabase
          .from("contacts")
          .select("id, name, display_name, phone_number, email, street, number, district, city, state, avatar_storage_path, is_anonymized, is_blocked, is_personal")
          .eq("organization_id", orgId)
          .in("id", batch),
      ),
      inBatches(ids, (batch) =>
        supabase
          .from("crm_lead_activities")
          .select("lead_id, performed_at, payload")
          .eq("organization_id", orgId)
          .eq("type", "cold_call_result")
          .in("lead_id", batch),
      ),
      // The most recent conversation for each contact: it is the one opened in the call screen.
      inBatches(contactIds, (batch) =>
        supabase
          .from("conversations")
          .select("id, contact_id, last_message_at")
          .eq("organization_id", orgId)
          .in("contact_id", batch),
      ),
    ]);
    // Ordering applies across batches, so sort here rather than in the database.
    tentativas.sort((a, b) => a.performed_at.localeCompare(b.performed_at));
    conversations.sort((a, b) => (b.last_message_at ?? "").localeCompare(a.last_message_at ?? ""));

    const conversationByContact = new Map<string, string>();
    for (const c of conversations) {
      if (!conversationByContact.has(c.contact_id)) conversationByContact.set(c.contact_id, c.id);
    }

    const stageById = new Map((stages ?? []).map((e) => [e.id, e]));
    const contactById = new Map(contacts.map((c) => [c.id, c]));
    const history = new Map<string, { em: string; resultado: string | null }[]>();
    for (const row of tentativas) {
      const items = history.get(row.lead_id) ?? [];
      items.push({
        em: row.performed_at,
        resultado: (row.payload as { resultado?: string } | null)?.resultado ?? null,
      });
      history.set(row.lead_id, items);
    }

    return ok(
      {
        funil: { id: found.funil.id, name: found.funil.name, slug: found.funil.slug, description: found.funil.description, position: found.funil.position, is_default: found.funil.is_default },
        roteiro: found.config.roteiro,
        leads: (leads ?? []).map((l) => {
          const contact = l.contact_id ? contactById.get(l.contact_id) : undefined;
          const callBlockReason = doNotCallReason(contact);
          // A contact who cannot receive a call needs no phone, email, address, or conversation
          // in the queue: the screen shows only the name and reason, and the data is not sent to the browser.
          const callableContact = callBlockReason ? undefined : contact;
          const attempts = history.get(l.id) ?? [];
          const latestAttempt = attempts[attempts.length - 1];
          const rua = callableContact ? [callableContact.street, callableContact.number].filter(Boolean).join(", ") : "";
          const city = callableContact ? [callableContact.city, callableContact.state].filter(Boolean).join(" - ") : "";
          return {
            id: l.id,
            titulo: l.title,
            descricao: l.description,
            tags: l.tags ?? [],
            contato_id: l.contact_id,
            contato_nome: contactName(contact),
            tem_foto: Boolean(contact?.avatar_storage_path && !contact.is_anonymized),
            nao_ligar: callBlockReason,
            telefone: callableContact?.phone_number ?? null,
            email: callableContact?.email ?? null,
            endereco: [rua, callableContact?.district, city].filter(Boolean).join(" - ") || null,
            conversa_id: l.contact_id && !callBlockReason ? (conversationByContact.get(l.contact_id) ?? null) : null,
            responsavel_id: l.owner_user_id,
            etapa: stageById.get(l.stage_id)?.slug ?? "",
            etapa_nome: stageById.get(l.stage_id)?.name ?? "",
            tentativas: attempts.length,
            ultima_tentativa_em: latestAttempt?.em ?? null,
            ultimo_resultado: latestAttempt?.resultado ?? null,
            historico: attempts,
            criado_em: l.created_at,
          };
        }),
      },
      { requestId },
    );
  } catch (err) {
    return fail("internal_error", (err as Error).message, 500, { requestId });
  }
}

export async function POST(): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "crm_pipelines" });
  if (!authz.ok) return authz.response;
  const disabledResponse = await ifColdCallDisabled(requestId);
  if (disabledResponse) return disabledResponse;
  const orgId = authz.org.orgId;
  const supabase = await createClient();

  try {
    // Double-clicking does not create two pipelines: return the one that already exists.
    const existing = await findColdCallPipeline(supabase, orgId);
    if (existing) return ok({ id: existing.funil.id }, { requestId });

    const pipelines = await readPipelines(supabase, orgId);
    const usados = pipelines.map((f) => f.name.toLowerCase());
    const name = usados.includes(COLD_CALL_PIPELINE_NAME.toLowerCase()) ? `${COLD_CALL_PIPELINE_NAME} (ligações)` : COLD_CALL_PIPELINE_NAME;
    const { data: created, error } = await supabase
      .from("crm_pipelines")
      .insert({
        organization_id: orgId,
        name: name,
        description: translate("Leads to call, one by one.", authz.user.idioma),
        slug: pipelineSlug(name, pipelines.map((f) => f.slug)),
        position: posicaoEntre(pipelines[pipelines.length - 1]?.position ?? null, null),
        is_default: false,
        settings: {
          cold_call: { ativo: true, roteiro: defaultScript(authz.user.idioma) },
          lost_reasons: [...COLD_CALL_LOSS_REASONS],
        },
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);

    const { error: stagesError } = await supabase.from("crm_stages").insert(
      COLD_CALL_STAGES.map((stage, i) => ({
        organization_id: orgId,
        pipeline_id: created.id,
        name: stage.name,
        slug: stage.slug,
        position: (i + 1) * 1000,
        is_won: stage.is_won,
        is_lost: stage.is_lost,
      })),
    );
    if (stagesError) {
      // Two writes without a transaction: a pipeline without a stage is a dead board, so do not leave it behind.
      await supabase.from("crm_pipelines").delete().eq("id", created.id).eq("organization_id", orgId);
      throw new Error(stagesError.message);
    }

    void audit({
      action: "pipeline.created",
      actorUserId: authz.user.id,
      organizationId: orgId,
      resourceType: "crm_pipeline",
      resourceId: created.id,
      requestId,
      metadata: { name: name, cold_call: true },
    });
    return ok({ id: created.id }, { status: 201, requestId });
  } catch (err) {
    return fail("internal_error", (err as Error).message, 500, { requestId });
  }
}

export async function PATCH(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "crm_pipelines" });
  if (!authz.ok) return authz.response;
  const disabledResponse = await ifColdCallDisabled(requestId);
  if (disabledResponse) return disabledResponse;
  const t = (text: string) => translate(text, authz.user.idioma);
  const orgId = authz.org.orgId;

  const parsed = scriptSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("unprocessable_entity", t("Write the script before saving."), 422, { requestId });

  const supabase = await createClient();
  try {
    const found = await findColdCallPipeline(supabase, orgId);
    if (!found) return fail("not_found", t("The cold call pipeline hasn't been created yet."), 404, { requestId });
    const settings = {
      ...(found.funil.settings as Record<string, unknown>),
      cold_call: { ativo: true, roteiro: parsed.data.roteiro },
    };
    const { error } = await supabase
      .from("crm_pipelines")
      .update({ settings: settings as never })
      .eq("id", found.funil.id)
      .eq("organization_id", orgId);
    if (error) throw new Error(error.message);

    void audit({
      action: "cold_call.script_updated",
      actorUserId: authz.user.id,
      organizationId: orgId,
      resourceType: "crm_pipeline",
      resourceId: found.funil.id,
      requestId,
    });
    return ok({ roteiro: parsed.data.roteiro }, { requestId });
  } catch (err) {
    return fail("internal_error", (err as Error).message, 500, { requestId });
  }
}
