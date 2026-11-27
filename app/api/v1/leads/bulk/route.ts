import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/leads/bulk */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { audit, isServiceRoleConfigured } from "@/lib/audit";
import { ApiError } from "@/lib/api/types";
import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { resolveOwnerPatch } from "@/lib/leads/owner-patch";
import { emitLeadActivity, stageChangeReason } from "@/lib/leads/activity-emitter";
import { registraFalhaDeAtividade } from "@/lib/leads/activity-write-failure";
import { bulkLeadActionSchema, validateRequest } from "@/lib/schemas";
import {
  decideMotivoDaPerda,
  etapaDePerda,
  razaoDaPerdaNaTimeline,
  recusaDeMotivoDaPerdaPeloBanco,
} from "@/lib/leads/motivo-da-perda";
import {
  modoDeReabertura,
  recusaReabertura,
} from "@/lib/leads/reabertura";
import {
  camposComAnexo,
  recusaDeCamposObrigatorios,
  settingsDoFunil,
  validaCamposExigidos,
} from "@/lib/leads/campos-exigidos";
import { createClient } from "@/lib/supabase/server";
import { observeServiceOrigin } from "@/lib/atendimento/origem";
import { createAdminClient } from "@/lib/supabase/admin";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

const MAX_BULK = 50;

/** One row returned by `fn_mover_leads_em_lote` (migration 0209). */
interface BulkMovedLead {
  lead_id: string;
  from_stage_id: string;
  pipeline_id: string;
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const supabase = await createClient();

  // spec 13 §4: writing is agent+ (viewer is read-only).
  const authz = await requireRole("agent", { requestId, resource: "crm_leads" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const user = authz.user;

  let input;
  try {
    input = await validateRequest(bulkLeadActionSchema, req);
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.code, err.message, err.status, {
        details: err.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    throw err;
  }

  if (input.lead_ids.length > MAX_BULK) {
    return fail("bulk_too_large", `${t("Maximum")} ${MAX_BULK} ${t("leads per batch.")}`, 422, { requestId });
  }

  // G3-04: assign is bulk owner reassignment → minimum ≥manager (spec 04 §6.5,
  // INB-03). Per-action gate:
  if (input.action === "assign") {
    const mgr = await requireRole("manager", { requestId, resource: "crm_leads" });
    if (!mgr.ok) return mgr.response;

    // The new owner must be an active agent+ member of the SAME org (trusted
    // source = authz, never the body).
    const ownerId = input.params.owner_user_id;
    if (ownerId !== null) {
      // INB-09 note 1: fail-closed. Membership validation only runs with the service
      // role (RLS on user_organizations doesn't show another member's …
      if (!isServiceRoleConfigured()) {
        return fail(
          "owner_validation_unavailable",
          t("Couldn't validate the owner right now. Try again in a moment."),
          422,
          { requestId },
        );
      }
      const admin = createAdminClient();
      const { data: member, error: memberErr } = await admin
        .from("user_organizations")
        .select("role")
        .eq("organization_id", authz.org.orgId)
        .eq("user_id", ownerId)
        .is("revoked_at", null)
        .maybeSingle();
      if (memberErr) return fail("internal_error", memberErr.message, 500, { requestId });
      if (!member || member.role === "viewer") {
        return fail(
          "invalid_owner",
          t("The owner isn't an active agent in this organization."),
          422,
          { requestId },
        );
      }
    }
  }

  // INB-09 note 2: trusted org source = active cookie org (authz), NEVER
  // inferred from the first lead.
  const organizationId = authz.org.orgId;
  // `lost_reason` is included in the select for the loss decision (issue #917):
  const { data: scoped } = await supabase
    .from("crm_leads")
    .select(
      "id, organization_id, tags, stage_id, pipeline_id, contact_id, lost_reason, custom_fields, won_reason, status",
    )
    .eq("organization_id", organizationId)
    .in("id", input.lead_ids);

  const visible = scoped ?? [];
  const first = visible[0];
  if (!first) {
    return fail(
      "not_found",
      t("No lead accessible in the operation."),
      404,
      { requestId },
    );
  }
  const visibleIds = visible.map((r) => r.id);

  let updatedCount = 0;
  const nowIso = new Date().toISOString();

  switch (input.action) {
    case "move": {
      // The batch closes N deals at once, and the database function is one transaction
      // ("move all or none"):
      const { data: destinationStage, error: stageError } = await supabase
        .from("crm_stages")
        .select("id, name, is_lost, is_won")
        .eq("id", input.params.stage_id)
        .maybeSingle();
      if (stageError) return fail("internal_error", stageError.message, 500, { requestId });
      if (!destinationStage) {
        return fail("not_found", t("Stage not found."), 404, { requestId });
      }

      const batchReason = input.params.lost_reason ?? null;
      let recusaDoMotivo: { codigo: string; mensagem: string } | null = null;
      const leadsWithoutReason: string[] = [];
      for (const row of visible) {
        const verdict = decideMotivoDaPerda({
          etapaDeDestino: destinationStage,
          motivo: batchReason,
          motivoAtual: row.lost_reason ?? null,
          idioma: user.idioma,
        });
        if (!verdict.ok) {
          recusaDoMotivo ??= { codigo: verdict.codigo, mensagem: verdict.mensagem };
          leadsWithoutReason.push(row.id);
        }
      }
      if (recusaDoMotivo) {
        return fail(recusaDoMotivo.codigo, recusaDoMotivo.mensagem, 422, {
          requestId,
          details: { lead_ids: leadsWithoutReason },
        });
      }

      // Function 0209 moves the batch in one transaction without checking `status`: for a
      // `novo_negocio` pipeline this would reopen the batch's closed cards.
      const settingsByPipeline = new Map<string, unknown>();
      for (const row of visible) {
        const pipelineId = (row as { pipeline_id?: string | null }).pipeline_id ?? "";
        if (!settingsByPipeline.has(pipelineId)) {
          settingsByPipeline.set(pipelineId, await settingsDoFunil(supabase, pipelineId || null));
        }
      }
      let recusaDeReabertura: { codigo: string; mensagem: string } | null = null;
      const reopenedInBatch: string[] = [];
      for (const row of visible) {
        const verdict = recusaReabertura({
          modo: modoDeReabertura(settingsByPipeline.get(row.pipeline_id ?? "")),
          statusAtual: row.status,
          etapaDestino: destinationStage,
          idioma: user.idioma,
        });
        if (verdict) {
          recusaDeReabertura ??= verdict;
          reopenedInBatch.push(row.id);
        }
      }
      if (recusaDeReabertura) {
        return fail(recusaDeReabertura.codigo, recusaDeReabertura.mensagem, 409, {
          requestId,
          details: { lead_ids: reopenedInBatch, use: "/api/v1/leads/{id}/retomar" },
        });
      }

      // Same rule as individual paths, here PER CARD: a card that fails is LISTED,
      // never moved silently — and since `fn_mover_leads_em_lote` is …
      const leadIdsMissingFields: string[] = [];
      const missingByLead: Record<string, { chave: string; rotulo: string }[]> = {};
      for (const row of visible) {
        const pipelineId = (row as { pipeline_id?: string | null }).pipeline_id ?? null;
        const rowSettings = settingsByPipeline.get(pipelineId ?? "") ?? null;
        const verdict = validaCamposExigidos({
          lead: row as unknown as Record<string, unknown>,
          settingsDoFunil: rowSettings,
          // ponytail: one database call per card, only in pipelines with a required file field.
          camposComAnexo: await camposComAnexo(supabase, rowSettings, organizationId, row.id),
          destino: {
            stageId: destinationStage.id,
            desfecho: destinationStage.is_won
              ? "won"
              : destinationStage.is_lost
                ? "lost"
                : null,
          },
          motivoDeGanho: (row as { won_reason?: string | null }).won_reason ?? null,
        });
        if (verdict.faltando.length > 0) {
          leadIdsMissingFields.push(row.id);
          missingByLead[row.id] = verdict.faltando;
        }
      }
      if (leadIdsMissingFields.length > 0) {
        const recusa = recusaDeCamposObrigatorios(
          Object.values(missingByLead).flat(),
          user.idioma,
        );
        return fail(recusa.codigo, recusa.mensagem, 422, {
          requestId,
          details: { lead_ids: leadIdsMissingFields, faltando: missingByLead },
        });
      }

      // Migration 0209: the database positions cards. Writing one scalar
      // `position_in_stage` for N rows would give EVERY card …
      const { data, error } = await supabase.rpc("fn_mover_leads_em_lote", {
        p_organization_id: organizationId,
        p_lead_ids: visibleIds,
        p_stage_id: input.params.stage_id,
        p_lost_reason: (batchReason ?? "").trim() || null,
      });
      if (error) {
        // Safety net (#917): a database refusal for a loss reason (the
        // reason was supplied but isn't in this pipeline's vocabulary) becomes a business refusal …
        const databaseRefusal = recusaDeMotivoDaPerdaPeloBanco(error, user.idioma);
        if (databaseRefusal) {
          return fail(databaseRefusal.codigo, databaseRefusal.mensagem, 422, { requestId });
        }
        return fail("internal_error", error.message, 500, { requestId });
      }
      const movedByDatabase = (data ?? []) as BulkMovedLead[];
      updatedCount = movedByDatabase.length;

      // Per-lead `lead.stage_changed` so the automation engine (which only
      // consumes per-entity events) fires for bulk moves too — mirrors …
      const moved = movedByDatabase.filter((r) => r.from_stage_id !== input.params.stage_id);

      // Wave 3 (CORE 2): moving 30 cards at once is 30 state changes —
      // each enters the bus, otherwise the entire batch is invisible …
      const stageNames = new Map<string, string>();
      const { data: stageRows } = await supabase
        .from("crm_stages")
        .select("id, name")
        .eq("organization_id", organizationId)
        .in("id", [input.params.stage_id, ...moved.map((r) => r.from_stage_id)]);
      for (const s of (stageRows ?? []) as Array<{ id: string; name: string }>) {
        stageNames.set(s.id, s.name);
      }

      // `/lose` writes `demand_closed` "Lost — <reason>" and one `lead.lost`
      // per lead.
      const statusDoCard = new Map(visible.map((l) => [l.id, l.status]));
      const motivoDoCard = new Map(visible.map((l) => [l.id, l.lost_reason ?? null]));
      // A NEW loss is when the destination stage closes the deal NOW: loss stage and card
      // that wasn't already lost. A previously lost card only changes stage.
      const isNewLoss = (row: BulkMovedLead) =>
        etapaDePerda(destinationStage) && statusDoCard.get(row.lead_id) !== "lost";
      // The reason cited in the row is what STAYED in the column: the batch reason if
      // supplied, otherwise the card's existing reason (a reopened card lost again …
      const retainedReason = (row: BulkMovedLead) =>
        (batchReason ?? "").trim() || (motivoDoCard.get(row.lead_id) ?? "").trim();

      await Promise.all(
        moved.map(async (row) => {
          const newLoss = isNewLoss(row);
          const motivo = newLoss ? retainedReason(row) : "";
          const r = await emitLeadActivity(supabase, {
            organizationId,
            leadId: row.lead_id,
            // ⚠️ THE TYPE REMAINS `stage_changed`; this is a declared decision, not
            // an oversight:
            type: "stage_changed",
            sourceModule: "crm",
            sourceId: row.lead_id,
            actor: { type: "user", id: user.id },
            reason:
              newLoss && motivo.length > 0
                ? razaoDaPerdaNaTimeline(motivo)
                : stageChangeReason(
                    stageNames.get(row.from_stage_id) ?? null,
                    stageNames.get(input.params.stage_id) ?? null,
                  ),
            payload: {
              // The outcome travels only when THIS card closed now — it's the same
              // `desfecho` that `/lose` puts in its row payload, and …
              ...(newLoss ? { desfecho: "lost" } : {}),
              from_stage_id: row.from_stage_id,
              to_stage_id: input.params.stage_id,
              pipeline_id: row.pipeline_id,
              bulk: true,
            },
          });
          if (!r.ok) {
            // Bulk is the worst case of the three: N leads moved, and one activity failure
            // disappears alongside the other N-1 successful ones.
            await registraFalhaDeAtividade(supabase, {
              organizationId,
              leadId: row.lead_id,
              tipo: "stage_changed",
              origem: "leads/bulk",
              erro: r.error,
              requestId,
            });
          }
          if (newLoss) {
            // Loss audit, per lead (#2887), as `/lose` does
            // (`encerraDemanda`):
            await audit({
              action: "lead.lost",
              actorUserId: user.id,
              organizationId,
              resourceType: "crm_lead",
              resourceId: row.lead_id,
              requestId,
              metadata: {
                actor_type: "user",
                from_stage_id: row.from_stage_id,
                to_stage_id: input.params.stage_id,
                lost_reason: motivo,
              },
            });
          }
        }),
      );
      await Promise.all(
        moved.map((row) =>
          supabase
            .rpc("emit_event", {
              p_event_type: "lead.stage_changed",
              p_entity_kind: "crm_lead",
              p_entity_id: row.lead_id,
              p_payload: {
                pipeline_id: row.pipeline_id,
                from_stage_id: row.from_stage_id,
                to_stage_id: input.params.stage_id,
              },
              p_metadata: { request_id: requestId, actor_user_id: user.id },
              p_organization_id: organizationId,
            })
            .then(({ error: emitError }) => {
              if (emitError) console.error("[lead.bulk_moved] emit_event failed", emitError.message);
            }),
        ),
      );
      break;
    }
    case "assign": {
      // 0070: the ownership trio comes from the shared helper. Writing only
      // owner_user_id broke in two ways:
      const owner = resolveOwnerPatch({ owner_user_id: input.params.owner_user_id });
      if (!owner.ok || !owner.patch) {
        return fail(
          "validation_failed",
          t("A lead has one owner: provide owner_user_id OR owner_agent_id."),
          422,
          { requestId },
        );
      }
      const patch: Record<string, unknown> = {
        ...owner.patch,
        updated_at: nowIso,
      };
      if (owner.patch.owner_kind !== null) {
        patch.assigned_at = nowIso;
      }
      const { data, error } = await supabase
        .from("crm_leads")
        .update(patch)
        .in("id", visibleIds)
        .select("id");
      if (error) return fail("internal_error", error.message, 500, { requestId });
      updatedCount = data?.length ?? 0;
      break;
    }
    case "tag": {
      const add = input.params.add ?? [];
      const remove = new Set(input.params.remove ?? []);
      // Compute next tags per row from already-fetched `scoped`.
      for (const row of visible) {
        const current = (row.tags ?? []) as string[];
        const next = Array.from(new Set([...current.filter((t) => !remove.has(t)), ...add]));
        const tagServiceOrigin = add.some((tag) => !current.includes(tag))
          ? await observeServiceOrigin(createAdminClient(), organizationId, row.contact_id)
          : null;
        const { error } = await supabase
          .from("crm_leads")
          .update({ tags: next, updated_at: nowIso })
          .eq("id", row.id);
        if (error) return fail("internal_error", error.message, 500, { requestId });
        updatedCount += 1;

        // Per-lead `lead.tag_added` (only-when-added), same contract as
        // updateLeadHandler, so the automation engine fires for bulk tags too.
        const addedTags = add.filter((t) => !current.includes(t));
        if (addedTags.length) {
          await createAdminClient()
            .rpc("emit_event", {
              p_event_type: "lead.tag_added",
              p_entity_kind: "crm_lead",
              p_entity_id: row.id,
              p_payload: { added_tags: addedTags, tags: next, service_origin: tagServiceOrigin },
              p_metadata: { request_id: requestId, actor_user_id: user.id },
              p_organization_id: organizationId,
            })
            .then(({ error: emitError }) => {
              if (emitError) console.error("[lead.bulk_tagged] emit_event failed", emitError.message);
            });
        }
      }
      break;
    }
    case "delete": {
      // crm_leads has no `is_archived` column → real DELETE.
      const { data, error } = await supabase
        .from("crm_leads")
        .delete()
        .in("id", visibleIds)
        .select("id");
      if (error) return fail("internal_error", error.message, 500, { requestId });
      updatedCount = data?.length ?? 0;
      break;
    }
  }

  // Aggregate event + aggregate audit (one record per bulk call).
  const eventType =
    input.action === "move"
      ? "lead.bulk_moved"
      : input.action === "assign"
        ? "lead.bulk_assigned"
        : input.action === "tag"
          ? "lead.bulk_tagged"
          : "lead.bulk_deleted";

  await supabase
    .rpc("emit_event", {
      p_event_type: eventType,
      p_entity_kind: "crm_lead",
      p_entity_id: null,
      p_payload: {
        action: input.action,
        lead_ids: visibleIds,
        params: "params" in input ? input.params : {},
      },
      p_metadata: { request_id: requestId, actor_user_id: user.id },
      p_organization_id: organizationId,
    })
    .then(({ error }) => {
      if (error) console.error("[lead.bulk] emit_event failed", error.message);
    });

  // Assign uses a dedicated aggregate audit action (spec 04 §6.5); other actions
  // keep the generic code. One entry per call, with the count.
  await audit({
    action: input.action === "assign" ? "leads.bulk_assigned" : "lead.bulk_action",
    actorUserId: user.id,
    organizationId,
    resourceType: "crm_lead",
    resourceId: null,
    requestId,
    metadata: {
      action: input.action,
      lead_ids: visibleIds,
      count: updatedCount,
      updated_count: updatedCount,
      ...(input.action === "assign" ? { owner_user_id: input.params.owner_user_id } : {}),
      params: "params" in input ? input.params : {},
    },
  });

  return ok({ updated_count: updatedCount, lead_ids: visibleIds }, { requestId });
}
