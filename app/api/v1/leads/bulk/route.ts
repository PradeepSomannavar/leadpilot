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

/** Uma linha do retorno de `fn_mover_leads_em_lote` (migration 0209). */
interface LeadMovidoEmLote {
  lead_id: string;
  from_stage_id: string;
  pipeline_id: string;
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const supabase = await createClient();

  // spec 13 §4: escrita é agent+ (viewer é read-only).
  const authz = await requireRole("agent", { requestId, resource: "crm_leads" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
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

  // G3-04: assign é reatribuição de dono em lote → piso ≥manager (spec 04 §6.5,
  // INB-03). Gate por-action:
  if (input.action === "assign") {
    const mgr = await requireRole("manager", { requestId, resource: "crm_leads" });
    if (!mgr.ok) return mgr.response;

    // Novo dono tem que ser membro ativo agent+ da MESMA org (org de fonte
    // confiável = authz, nunca body).
    const ownerId = input.params.owner_user_id;
    if (ownerId !== null) {
      // INB-09 nota 1: fail-closed. A validação de membership só roda com service
      // role (a RLS de user_organizations não mostra membership alheio a um …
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

  // INB-09 nota 2: org de fonte confiável = org ativa do cookie (authz), NUNCA
  // inferida do 1º lead.
  const organizationId = authz.org.orgId;
  // `lost_reason` entra no select por causa da decisão de perda (issue #917):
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
      // O lote fecha N negócios de uma vez e a função do banco é uma transação só
      // ("move todos ou não move nenhum"):
      const { data: etapaDeDestino, error: etapaErr } = await supabase
        .from("crm_stages")
        .select("id, name, is_lost, is_won")
        .eq("id", input.params.stage_id)
        .maybeSingle();
      if (etapaErr) return fail("internal_error", etapaErr.message, 500, { requestId });
      if (!etapaDeDestino) {
        return fail("not_found", t("Stage not found."), 404, { requestId });
      }

      const motivoDoLote = input.params.lost_reason ?? null;
      let recusaDoMotivo: { codigo: string; mensagem: string } | null = null;
      const leadsSemMotivo: string[] = [];
      for (const linha of visible) {
        const veredito = decideMotivoDaPerda({
          etapaDeDestino,
          motivo: motivoDoLote,
          motivoAtual: linha.lost_reason ?? null,
          idioma: user.idioma,
        });
        if (!veredito.ok) {
          recusaDoMotivo ??= { codigo: veredito.codigo, mensagem: veredito.mensagem };
          leadsSemMotivo.push(linha.id);
        }
      }
      if (recusaDoMotivo) {
        return fail(recusaDoMotivo.codigo, recusaDoMotivo.mensagem, 422, {
          requestId,
          details: { lead_ids: leadsSemMotivo },
        });
      }

      // A função 0209 move o lote numa transação só, sem olhar `status`: para um
      // funil `novo_negocio` isso reabriria os cards encerrados do lote.
      const settingsPorFunil = new Map<string, unknown>();
      for (const linha of visible) {
        const funilId = (linha as { pipeline_id?: string | null }).pipeline_id ?? "";
        if (!settingsPorFunil.has(funilId)) {
          settingsPorFunil.set(funilId, await settingsDoFunil(supabase, funilId || null));
        }
      }
      let recusaDeReabertura: { codigo: string; mensagem: string } | null = null;
      const reabertosNoLote: string[] = [];
      for (const linha of visible) {
        const veredito = recusaReabertura({
          modo: modoDeReabertura(settingsPorFunil.get(linha.pipeline_id ?? "")),
          statusAtual: linha.status,
          etapaDestino: etapaDeDestino,
          idioma: user.idioma,
        });
        if (veredito) {
          recusaDeReabertura ??= veredito;
          reabertosNoLote.push(linha.id);
        }
      }
      if (recusaDeReabertura) {
        return fail(recusaDeReabertura.codigo, recusaDeReabertura.mensagem, 409, {
          requestId,
          details: { lead_ids: reabertosNoLote, use: "/api/v1/leads/{id}/retomar" },
        });
      }

      // A mesma régua dos caminhos individuais, aqui por CARD: quem não passa
      // é LISTADO, nunca movido em silêncio — e como `fn_mover_leads_em_lote` é …
      const leadIdsSemCampos: string[] = [];
      const faltandoPorCard: Record<string, { chave: string; rotulo: string }[]> = {};
      for (const linha of visible) {
        const funilId = (linha as { pipeline_id?: string | null }).pipeline_id ?? null;
        const settingsDaLinha = settingsPorFunil.get(funilId ?? "") ?? null;
        const veredito = validaCamposExigidos({
          lead: linha as unknown as Record<string, unknown>,
          settingsDoFunil: settingsDaLinha,
          // ponytail: uma ida ao banco por card, e só em funil com campo de arquivo exigível.
          camposComAnexo: await camposComAnexo(supabase, settingsDaLinha, organizationId, linha.id),
          destino: {
            stageId: etapaDeDestino.id,
            desfecho: etapaDeDestino.is_won
              ? "won"
              : etapaDeDestino.is_lost
                ? "lost"
                : null,
          },
          motivoDeGanho: (linha as { won_reason?: string | null }).won_reason ?? null,
        });
        if (veredito.faltando.length > 0) {
          leadIdsSemCampos.push(linha.id);
          faltandoPorCard[linha.id] = veredito.faltando;
        }
      }
      if (leadIdsSemCampos.length > 0) {
        const recusa = recusaDeCamposObrigatorios(
          Object.values(faltandoPorCard).flat(),
          user.idioma,
        );
        return fail(recusa.codigo, recusa.mensagem, 422, {
          requestId,
          details: { lead_ids: leadIdsSemCampos, faltando: faltandoPorCard },
        });
      }

      // Migration 0209: quem posiciona é o banco. Escrever aqui um
      // `position_in_stage` escalar para N linhas dava a TODOS os cards do lote …
      const { data, error } = await supabase.rpc("fn_mover_leads_em_lote", {
        p_organization_id: organizationId,
        p_lead_ids: visibleIds,
        p_stage_id: input.params.stage_id,
        p_lost_reason: (motivoDoLote ?? "").trim() || null,
      });
      if (error) {
        // Rede de segurança (#917): a recusa do banco por motivo da perda (o
        // motivo veio, mas não é do vocabulário deste funil) vira recusa de …
        const recusaDoBanco = recusaDeMotivoDaPerdaPeloBanco(error, user.idioma);
        if (recusaDoBanco) {
          return fail(recusaDoBanco.codigo, recusaDoBanco.mensagem, 422, { requestId });
        }
        return fail("internal_error", error.message, 500, { requestId });
      }
      const movidosNoBanco = (data ?? []) as LeadMovidoEmLote[];
      updatedCount = movidosNoBanco.length;

      // Per-lead lead.stage_changed so the automation engine (which only
      // consumes per-entity events) fires for bulk moves too — mirrors …
      const movidos = movidosNoBanco.filter((r) => r.from_stage_id !== input.params.stage_id);

      // Wave 3 (CORE 2): mover 30 cards de uma vez é 30 mudanças de estado —
      // cada uma entra no barramento, senão o lote inteiro fica invisível na …
      const nomesEstagio = new Map<string, string>();
      const { data: stageRows } = await supabase
        .from("crm_stages")
        .select("id, name")
        .eq("organization_id", organizationId)
        .in("id", [input.params.stage_id, ...movidos.map((r) => r.from_stage_id)]);
      for (const s of (stageRows ?? []) as Array<{ id: string; name: string }>) {
        nomesEstagio.set(s.id, s.name);
      }

      // A `/lose` grava `demand_closed` "Perdido — <motivo>" e um `lead.lost`
      // por lead.
      const statusDoCard = new Map(visible.map((l) => [l.id, l.status]));
      const motivoDoCard = new Map(visible.map((l) => [l.id, l.lost_reason ?? null]));
      // Perda NOVA é a que a etapa de destino fecha AGORA: etapa de perda e card
      // que não estava perdido. Quem já estava perdido só troca de etapa.
      const ehPerdaNova = (row: LeadMovidoEmLote) =>
        etapaDePerda(etapaDeDestino) && statusDoCard.get(row.lead_id) !== "lost";
      // O motivo que a linha cita é o que FICOU na coluna: o do lote quando ele
      // veio, senão o que o card já tinha (card reaberto que se perde de novo …
      const motivoQueFicou = (row: LeadMovidoEmLote) =>
        (motivoDoLote ?? "").trim() || (motivoDoCard.get(row.lead_id) ?? "").trim();

      await Promise.all(
        movidos.map(async (row) => {
          const perdaNova = ehPerdaNova(row);
          const motivo = perdaNova ? motivoQueFicou(row) : "";
          const r = await emitLeadActivity(supabase, {
            organizationId,
            leadId: row.lead_id,
            // ⚠️ O TIPO SEGUE `stage_changed`, e isso é decisão declarada, não
            // esquecimento:
            type: "stage_changed",
            sourceModule: "crm",
            sourceId: row.lead_id,
            actor: { type: "user", id: user.id },
            reason:
              perdaNova && motivo.length > 0
                ? razaoDaPerdaNaTimeline(motivo)
                : stageChangeReason(
                    nomesEstagio.get(row.from_stage_id) ?? null,
                    nomesEstagio.get(input.params.stage_id) ?? null,
                  ),
            payload: {
              // O desfecho só viaja quando ESTE card fechou agora — é o mesmo
              // `desfecho` que a `/lose` põe no payload da linha dela, e é o …
              ...(perdaNova ? { desfecho: "lost" } : {}),
              from_stage_id: row.from_stage_id,
              to_stage_id: input.params.stage_id,
              pipeline_id: row.pipeline_id,
              bulk: true,
            },
          });
          if (!r.ok) {
            // O bulk é o pior caso dos três: N leads movidos, e uma falha de
            // atividade some junto com as outras N-1 que deram certo.
            await registraFalhaDeAtividade(supabase, {
              organizationId,
              leadId: row.lead_id,
              tipo: "stage_changed",
              origem: "leads/bulk",
              erro: r.error,
              requestId,
            });
          }
          if (perdaNova) {
            // A auditoria da PERDA, por lead (#2887), como a `/lose` faz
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
        movidos.map((row) =>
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
      // 0070: o trio de posse vem do helper compartilhado. Escrever só
      // owner_user_id aqui quebrava de dois jeitos:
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

        // Per-lead lead.tag_added (only-when-added), same contract as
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

  // Assign audita com action agregada dedicada (spec 04 §6.5); as demais ações
  // mantêm o code genérico. Uma única entrada por chamada, com a contagem.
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
