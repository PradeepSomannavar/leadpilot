/** POST /api/v1/calls */
import { requireSupportWrite } from "@/lib/impersonate/support";
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { ApiError } from "@/lib/api/types";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createCallSchema, listCallsQuerySchema } from "@/lib/schemas/calls";
import { validateRequest } from "@/lib/schemas/_validate";
import { createClient } from "@/lib/supabase/server";
import { originateCall } from "@/lib/voip/ariClient";
import { idsDeContatosPessoais } from "@/app/api/v1/conversations/_handler";

export const dynamic = "force-dynamic";

const LIST_COLS =
  "id, direction, status, end_reason, peer_phone, handled_by, started_at, answered_at, ended_at, duration_ms, transcript";

/**
 * Traduz o vocabulário compartilhado (status do binário WaCalls upstream +
 * end_reason livre) pro vocabulário rico que a tela de chamadas SIP sempre …
 */
export function mapStatusParaApi(status: string, endReason: string | null): string {
  if (status === "connected") return "in_progress";
  if (status !== "ended") return "ringing"; // starting|ringing
  switch (endReason) {
    case "timeout":
      return "no_answer";
    case "busy":
      return "busy";
    case "failed":
      return "failed";
    case "cancelled":
      return "canceled";
    // Bloqueado na ligação é recusado — a recusada (contato
    // "privado") cai em "Cancelada", o rótulo existente mais próximo de …
    case "contact_blocked":
      return "canceled";
    default:
      return "completed";
  }
}

/**
 * GET /api/v1/calls — lista chamadas SIP da org ativa, mais recente primeiro.
 * `provider=eq.sip` sempre:
 */
export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "voice_calls" });
  if (!authz.ok) return authz.response;
  const { org: activeOrg } = authz;

  const params = Object.fromEntries(new URL(req.url).searchParams.entries());
  const parsed = listCallsQuerySchema.safeParse(params);
  if (!parsed.success) {
    return fail("validation_failed", "Invalid query.", 422, { requestId, details: parsed.error.flatten() });
  }
  const q = parsed.data;

  const supabase = await createClient();
  let query = supabase
    .from("voice_calls")
    .select(LIST_COLS)
    .eq("organization_id", activeOrg.orgId)
    .eq("provider", "sip")
    .order("started_at", { ascending: false })
    .limit(q.limit);

  // Chamada de pessoal fica ESCONDIDA (spec 21, etapa 14): some do histórico e
  // só volta ao desmarcar.
  const pessoais = await idsDeContatosPessoais(supabase, activeOrg.orgId);
  if (pessoais.length > 0) {
    query = query.not("contact_id", "in", `(${pessoais.join(",")})`);
  }

  if (q.direction) query = query.eq("direction", q.direction);

  const { data, error } = await query;
  if (error) return fail("internal_error", error.message, 500, { requestId });

  const rows = (data ?? []).map((row) => {
    const apiStatus = mapStatusParaApi(row.status, row.end_reason);
    return {
      id: row.id,
      direction: row.direction,
      status: apiStatus,
      // peer_phone é sempre o número do cliente — a UI só lê o campo que
      // bate com a direção (counterpartNumber em app/app/calls/_client.tsx) …
      from_number: row.peer_phone,
      to_number: row.peer_phone,
      handled_by: row.handled_by,
      started_at: row.started_at,
      answered_at: row.answered_at,
      ended_at: row.ended_at,
      duration_seconds: row.duration_ms != null ? Math.round(row.duration_ms / 1000) : null,
      transcript: row.transcript,
    };
  });

  // Filtro de status é pós-mapeamento (o vocabulário rico não existe no
  // banco) — aplicado aqui em vez de no query builder acima.
  const filtered = q.status ? rows.filter((r) => r.status === q.status) : rows;

  return ok(filtered, { requestId });
}

export async function POST(req: NextRequest): Promise<Response> {
  // Guarda de EFEITO do acompanhamento administrativo, ANTES do RBAC e do
  // client de service role:
  const acompanhamentoNegado = await requireSupportWrite();
  if (acompanhamentoNegado) return acompanhamentoNegado;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "voice_calls" });
  if (!authz.ok) return authz.response;
  const { user: authUser, org: activeOrg } = authz;

  let input;
  try {
    input = await validateRequest(createCallSchema, req);
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.code, err.message, err.status, {
        details: err.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    throw err;
  }

  const supabase = await createClient();

  // Ligar para pessoal é envio para fora da operação (spec 21, etapa 12):
  {
    let contatoId: string | null = input.contactId ?? null;
    if (!contatoId && input.leadId) {
      const { data: negocio } = await supabase
        .from("crm_leads")
        .select("contact_id")
        .eq("organization_id", activeOrg.orgId)
        .eq("id", input.leadId)
        .maybeSingle();
      contatoId = ((negocio as { contact_id?: string | null } | null)?.contact_id ?? null) as
        | string
        | null;
    }
    if (contatoId) {
      const { data: alvo } = await supabase
        .from("contacts")
        .select("is_personal")
        .eq("organization_id", activeOrg.orgId)
        .eq("id", contatoId)
        .maybeSingle();
      if ((alvo as { is_personal?: boolean } | null)?.is_personal === true) {
        return fail("forbidden", "Contact marked as personal.", 403, { requestId });
      }
    }
  }

  // Trunk da organização (Configurações > Trunk SIP) — fallback pro env pra
  // quem ainda não cadastrou nada na tela.
  const { data: trunkConfig } = await supabase
    .from("voip_trunk_settings")
    .select("endpoint_name, is_active")
    .eq("organization_id", activeOrg.orgId)
    .maybeSingle();
  const trunkEndpoint =
    trunkConfig && trunkConfig.is_active ? trunkConfig.endpoint_name : process.env.VOIP_TRUNK_ENDPOINT;
  if (!trunkEndpoint) {
    return fail(
      "trunk_not_configured",
      "No SIP trunk set up for this organization (Settings > SIP Trunk).",
      422,
      { requestId },
    );
  }

  // Gerado ANTES do insert e passado como `channelId` pro ARI (originateCall):
  const channelId = randomUUID();

  const { data: callRow, error: insertError } = await supabase
    .from("voice_calls")
    .insert({
      organization_id: activeOrg.orgId,
      provider: "sip",
      direction: "outbound",
      status: "ringing",
      peer_phone: input.toNumber,
      lead_id: input.leadId ?? null,
      contact_id: input.contactId ?? null,
      owner_user_id: input.mode === "human" ? authUser.id : null,
      handled_by: input.mode === "human" ? "human" : "ai",
      started_at: new Date().toISOString(),
      asterisk_channel_id: channelId,
    })
    .select()
    .single();

  if (insertError || !callRow) {
    return fail("internal_error", insertError?.message ?? "failed_to_create_call", 500, { requestId });
  }

  try {
    const channel = await originateCall({
      toNumber: input.toNumber,
      fromNumber: process.env.VOIP_DEFAULT_CALLER_ID,
      trunkEndpoint,
      callerLabel: input.mode,
      channelId,
    });

    await audit({
      action: "call.created",
      actorUserId: authUser.id,
      organizationId: activeOrg.orgId,
      resourceType: "voice_calls",
      resourceId: callRow.id,
      requestId,
      metadata: { direction: "outbound", mode: input.mode, to_number: input.toNumber },
    });

    return ok({ callId: callRow.id, channelId: channel.id }, { status: 201, requestId });
  } catch (err) {
    await supabase.from("voice_calls").update({ status: "ended", end_reason: "failed" }).eq("id", callRow.id);
    return fail("originate_failed", err instanceof Error ? err.message : "originate_failed", 502, { requestId });
  }
}
