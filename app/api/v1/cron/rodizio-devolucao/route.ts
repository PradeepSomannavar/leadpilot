/**
  * GET/POST /api/v1/cron/rodizio-devolucao — returns to the QUEUE a conversation that
  * rotation assigned but nobody answered (issue #2985, slice 1).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { authorizeCron } from "@/lib/auth/cron-auth";
import { recursoOcioso } from "@/lib/cron/piso-ocioso";
import {
  avaliarEntregaAoRodizio,
  CHAVE_DA_DEVOLUCAO_AO_RODIZIO,
  houveRespostaHumanaDepoisDaEntrega,
  lerPrazoDeDevolucaoAoRodizioMinutos,
  registrarDevolucaoAoRodizio,
  type ConversaEntregueAoRodizio,
  type MarcasDeDevolucaoAoRodizio,
} from "@/lib/escalacao/devolucao-ao-rodizio";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/** Cap on conversations read per run; anything left is picked up next time. */
const SCAN_LIMIT = 500;

/**
  * Cap on assignment events read per run. Intentionally generous (4 per
  * conversation), and overflow is SAFE:
 */
const ASSIGNMENT_EVENT_LIMIT = SCAN_LIMIT * 4;

/** The product acts, not a person. */
const CRON_ACTOR = { type: "webhook_source", id: "cron:rodizio-devolucao" } as const;

export interface DevolucaoAoRodizioResultado {
  organizacoes: number;
  examinadas: number;
  devolvidas: number;
  falhas: number;
}

/**
  * Organizations with this deadline enabled. The range filter is applied in memory
  * for the same reason as the sibling cron:
 */
async function deadlinesByOrganization(admin: SupabaseClient): Promise<Map<string, number>> {
  const { data, error } = await admin
    .from("organizations")
    .select("id, settings")
    .not("settings->routing->unanswered_return_minutes", "is", null);
  if (error) throw new Error(`organizations: ${error.message}`);
  const deadlines = new Map<string, number>();
  for (const row of (data ?? []) as Array<{ id: string; settings: unknown }>) {
    const minutes = lerPrazoDeDevolucaoAoRodizioMinutos(row.settings);
    if (minutes !== null) deadlines.set(row.id, minutes);
  }
  return deadlines;
}

/** The reason and timestamp of each conversation's LAST assignment event. */
async function lastEventByConversation(
  admin: SupabaseClient,
  conversationIds: string[],
): Promise<Map<string, { motivo: string | null; em: string | null }>> {
  const eventMap = new Map<string, { motivo: string | null; em: string | null }>();
  if (conversationIds.length === 0) return eventMap;
  const { data, error } = await admin
    .from("conversation_assignment_events")
    .select("conversation_id, reason, created_at")
    .in("conversation_id", conversationIds)
    .order("created_at", { ascending: false })
    .limit(ASSIGNMENT_EVENT_LIMIT);
  if (error) throw new Error(`conversation_assignment_events: ${error.message}`);
  for (const e of (data ?? []) as Array<{ conversation_id: string; reason: string | null; created_at: string }>) {
        // Descending order: the FIRST row for each conversation is the latest event.
    if (!eventMap.has(e.conversation_id)) eventMap.set(e.conversation_id, { motivo: e.reason, em: e.created_at });
  }
  return eventMap;
}

/**
  * The last HUMAN reply in the conversation, at any time. The "after assignment" cutoff
  * belongs to the pure rule (`houveRespostaHumanaDepoisDaEntrega`) — so there is only …
 */
async function lastHumanReply(
  admin: SupabaseClient,
  organizationId: string,
  conversationId: string,
): Promise<{ lido: boolean; em: string | null }> {
  const { data, error } = await admin
    .from("messages")
    .select("created_at")
    .eq("organization_id", organizationId)
    .eq("conversation_id", conversationId)
    .eq("direction", "outbound")
    .in("sent_via", ["user", "external_device"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    logger.warn("[rodizio-devolucao] não consegui ler a última resposta humana", {
      conversation_id: conversationId,
      error: error.message,
    });
    return { lido: false, em: null };
  }
  return { lido: true, em: (data as { created_at: string } | null)?.created_at ?? null };
}

/**
  * Writes the exclusion marker and returns the conversation to rotation.
  * `false` = the conversation changed since it was read (race
 */
async function returnToRotation(
  admin: SupabaseClient,
  conversation: ConversaEntregueAoRodizio,
  minutes: number,
  now: Date,
): Promise<{ ok: true; devolucoes: number } | { ok: false; erro: string; detalhe?: string }> {
  const owner = conversation.assigned_to_user_id;
  if (owner === null) return { ok: false, erro: "sem_dono" };

  const writeMetadata = (value: unknown) =>
    admin
      .from("conversations")
      .update({ metadata: value })
      .eq("id", conversation.id)
      .eq("organization_id", conversation.organization_id);

    // (1) MARKER first: that person is excluded from THIS conversation for 24 h, and
    // the return is counted (that's what removes the conversation from the cycle on the second run).
  const metadata = registrarDevolucaoAoRodizio(conversation.metadata, owner, now.getTime());
  const { error: markErr } = await writeMetadata(metadata);
  if (markErr) {
        // Nothing has been released yet: failure doesn't leave a conversation in the queue without a marker.
    return { ok: false, erro: "marca_nao_gravada", detalhe: markErr.message };
  }

  /**
      * The marker was written, but the return did NOT happen (race or database error):
      * restore the metadata that was read.
   */
  const revertMarker = async (errorCode: string, detalhe?: string) => {
    const { error: revertErr } = await writeMetadata(conversation.metadata);
    if (revertErr) return { ok: false as const, erro: "marca_nao_revertida", detalhe: `${errorCode}: ${revertErr.message}` };
    return { ok: false as const, erro: errorCode, ...(detalhe ? { detalhe } : {}) };
  };

    // (2) Release the owner using the usual rule. `p_enforce_expected: true` with the
    // owner READ:
  const { data: released, error: releaseErr } = await admin.rpc("fn_conversation_assign", {
    p_organization_id: conversation.organization_id,
    p_conversation_id: conversation.id,
    p_to_user_id: null as unknown as string,
    p_reason: "release",
    p_expected_assignee: owner,
    p_enforce_expected: true,
  });
  if (releaseErr) return revertMarker("release_failed", releaseErr.message);
  const releasedRow = Array.isArray(released) ? released[0] : released;
  if (!releasedRow) return revertMarker("assignment_conflict");

    // (3) Return the conversation TO ROTATION. Since 9346 (#3937), THIS step requests it —
    // the release trigger stopped emitting on unassign.
  const { error: routingErr } = await admin.rpc("fn_request_channel_routing", {
    p_org: conversation.organization_id,
    p_conversation: conversation.id,
  });
  if (routingErr) return { ok: false, erro: "routing_nao_pedido", detalhe: routingErr.message };

  const marker = metadata[CHAVE_DA_DEVOLUCAO_AO_RODIZIO] as MarcasDeDevolucaoAoRodizio;
  return { ok: true, devolucoes: marker.devolucoes };
}

export async function devolverConversasAoRodizio(
  admin: SupabaseClient,
  requestId: string,
  now: Date = new Date(),
): Promise<DevolucaoAoRodizioResultado> {
  const deadlineByOrg = await deadlinesByOrganization(admin);
  if (deadlineByOrg.size === 0) return { organizacoes: 0, examinadas: 0, devolvidas: 0, falhas: 0 };
  const orgIds = [...deadlineByOrg.keys()];

  const { data, error } = await admin
    .from("conversations")
    .select("id, organization_id, status, assigned_to_user_id, metadata")
    .in("organization_id", orgIds)
    .in("status", ["open", "pending", "claimed", "ai_handling"])
        // WhatsApp groups are always human-owned: rotation never distributes them, so
        // there is no rotation assignment to undo.
    .eq("is_group", false)
        // With no owner, there is no assignment to undo — the conversation is already queued.
    .not("assigned_to_user_id", "is", null)
    .limit(SCAN_LIMIT);
  if (error) throw new Error(`conversations: ${error.message}`);
  const rows = (data ?? []) as Array<{
    id: string;
    organization_id: string;
    status: string | null;
    assigned_to_user_id: string | null;
    metadata: unknown;
  }>;

  const events = await lastEventByConversation(
    admin,
    rows.map((l) => l.id),
  );

  let returned = 0;
  let failures = 0;
  for (const row of rows) {
    const event = events.get(row.id);
    const conversation: ConversaEntregueAoRodizio = {
      ...row,
      ultimoEventoMotivo: event?.motivo ?? null,
      entregueEm: event?.em ?? null,
    };

        // Cheap gate first: only those that pass it cost a query for the
    // message.
    const gate = avaliarEntregaAoRodizio(conversation, { prazoPorOrg: deadlineByOrg, agoraMs: now.getTime() });
    if (!gate.candidata) continue;

    const reply = await lastHumanReply(admin, conversation.organization_id, conversation.id);
    if (!reply.lido) continue;
    if (houveRespostaHumanaDepoisDaEntrega(gate.entregueEm, reply.em)) continue;

    const r = await returnToRotation(admin, conversation, gate.minutos, now);
    if (r.ok) {
      returned++;
            // One row per conversation: the RUN row says the cron ran; this says
            // WHAT happened and to whom.
      await audit({
        action: "conversation.returned_to_routing_queue",
        organizationId: conversation.organization_id,
        resourceType: "conversation",
        resourceId: conversation.id,
        bypassedRls: true,
        requestId,
        metadata: {
          actor_type: CRON_ACTOR.type,
          user_id: conversation.assigned_to_user_id,
          apos_minutos: gate.minutos,
          devolucoes: r.devolucoes,
          entregue_em: gate.entregueEm,
        },
      });
      continue;
    }
        // Benign race: the person took over the conversation between read and write and
        // won — the final state is what we wanted (the conversation has an owner).
    if (r.erro === "assignment_conflict") continue;
    failures++;
    logger.error("[rodizio-devolucao] devolução ao rodízio falhou", {
      conversation_id: conversation.id,
      organization_id: conversation.organization_id,
      erro: r.erro,
      detalhe: r.detalhe,
      requestId,
    });
  }

  return { organizacoes: deadlineByOrg.size, examinadas: rows.length, devolvidas: returned, falhas: failures };
}

/** WHAT RUNS AFTER THE IDLE-FLOOR GATE (#3773), in file order. */
const PASSOS_DEPOIS_DO_PORTAO = [
  "let resultado",
  "try",
  "if (resultado.devolvidas > 0 || resultado.falhas > 0)",
  "return",
] as const;
void PASSOS_DEPOIS_DO_PORTAO;

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!authorizeCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

    // IDLE FLOOR (#3731): with no assigned conversation, there is no rotation assignment to undo.
  if (await recursoOcioso("devolucao_ao_rodizio")) return ok({ pulado: "recurso_ocioso" }, { requestId });

  let resultado: DevolucaoAoRodizioResultado;
  try {
    resultado = await devolverConversasAoRodizio(createAdminClient(), requestId);
  } catch (err) {
    logger.error("[rodizio-devolucao] varredura falhou", {
      error: err instanceof Error ? err.message : String(err),
      requestId,
    });
    return fail("internal_error", "Failed to scan conversations.", 500, { requestId });
  }

    // Each return is audited per conversation. The run row exists to show that the
    // deadline was reached, and only when the run had an effect.
  if (resultado.devolvidas > 0 || resultado.falhas > 0) {
    await audit({
      action: "conversation.routing_return_run",
      organizationId: null,
      bypassedRls: true,
      metadata: { ...resultado },
      requestId,
    });
  }

  return ok(resultado, { requestId });
}

export async function GET(req: NextRequest): Promise<Response> {
  return handle(req);
}

export async function POST(req: NextRequest): Promise<Response> {
  return handle(req);
}
