/**
 * GET /api/v1/campaigns — list campaigns.
 * POST /api/v1/campaigns — create a draft.
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { EMPTY_FILTER } from "@/lib/campaigns/audience";
import {
  writeFields,
  decideContent,
  decideSpeed,
  rejectionPhrase,
  readChannelMode,
} from "@/lib/campaigns/channel-content";
import { writePool } from "@/lib/campaigns/number-pool";
import {
  encodeCursor,
  createCampaignSchema,
  decodeCursor,
  listCampaignsSchema,
} from "@/lib/campaigns/schemas";
import { translate } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const LIST_COLUMNS =
  "id, name, status, channel_session_id, snapshot_total, snapshot_eligible, snapshot_excluded, " +
  "scheduled_at, started_at, completed_at, cancelled_at, created_at, created_by, " +
  "pipeline_id, stage_id, agent_id, message_mode, email_subject, provider_template_name";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "campaigns" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);

  const params = Object.fromEntries(new URL(req.url).searchParams.entries());
  const parsed = listCampaignsSchema.safeParse(params);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid query."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }
  const q = parsed.data;

  const supabase = await createClient();
  let query = supabase
    .from("campaigns")
    .select(LIST_COLUMNS)
    .eq("organization_id", authz.org.orgId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(q.limit + 1);

  if (q.status) query = query.eq("status", q.status);
  if (q.cursor) {
    const c = decodeCursor(q.cursor);
    if (!c) return fail("invalid_cursor", t("Invalid cursor."), 400, { requestId });
    query = query.or(`created_at.lt.${c.created_at},and(created_at.eq.${c.created_at},id.lt.${c.id})`);
  }

  const { data, error } = await query;
  if (error) return fail("internal_error", error.message, 500, { requestId });

  const rows = data ?? [];
  const hasMore = rows.length > q.limit;
  const page = hasMore ? rows.slice(0, q.limit) : rows;
  const last = page[page.length - 1] as { created_at: string; id: string } | undefined;

  return ok(page, {
    requestId,
    meta: {
      cursor: hasMore && last ? encodeCursor(last) : null,
      has_more: hasMore,
    },
  });
}

export async function POST(req: NextRequest): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "campaigns" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { user, org } = authz;

  const parsed = createCampaignSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid data."), 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }
  const entrada = parsed.data;

  // ADMIN client for writes, not the session client: migration 0375 grants the
  // `authenticated` role SELECT only (the screen reads;
  const supabase = createAdminClient();
  // The connection is checked AGAINST THE ORGANIZATION: the composite FK from 0375 would reject
  // another tenant's number, but the database rejection would arrive as a generic error. …
  const channel = await readChannelMode(supabase, org.orgId, entrada.channel_session_id ?? null);
  if (!channel.existe) {
    return fail(
      "campanha_canal_indisponivel",
      t("Choose a WhatsApp connection from this organization."),
      409,
      { requestId },
    );
  }
  // Content follows what the channel accepts: free text on QR, approved template on the
  // official channel (migration 0710), subject + body in email (9334).
  const conteudo = await decideContent(supabase, {
    organizationId: org.orgId,
    channelSessionId: entrada.channel_session_id ?? null,
    extras: entrada.channel_session_ids ?? [],
    modoDoCanal: channel.modo,
    pedido: entrada,
  });
  if (!conteudo.ok) {
    return fail(conteudo.codigo, t(conteudo.mensagem), conteudo.status, { requestId });
  }
  // Fast and broadcast only with an approved template (migrations 0711 and 0712);
  // broadcast only on a number that supports it, with fixed-text variables.
  const speed = decideSpeed({
    pedida: entrada.velocidade,
    atual: "gradual",
    modo: conteudo.modo,
    transmissao: channel.transmissao,
    variaveis: conteudo.colunas.provider_template_variables,
  });
  if (!speed.ok) {
    return fail(speed.codigo, rejectionPhrase(speed, t), speed.status, { requestId });
  }

  const speedToDb: Record<string, string> = {
    rapida: "fast",
    transmissao: "broadcast",
  };
  const { data, error } = await supabase
    .from("campaigns")
    .insert({
      organization_id: org.orgId,
      name: entrada.name,
      description: entrada.description ?? null,
      channel_session_id: entrada.channel_session_id ?? null,
      // The SAME decision that validated becomes the row: subject, mode, and body come
      // together from here (`camposDeGravacao`), without the route rewriting the text.
      ...writeFields(conteudo, entrada.message_body),
      legal_basis: entrada.base_legal,
      lia_ref: entrada.lia_ref ?? null,
      audience_filter: entrada.audience_filter ?? EMPTY_FILTER,
      interval_seconds: entrada.intervalo_segundos ?? null,
      window_start_hour: entrada.janela_inicio_hora ?? null,
      window_end_hour: entrada.janela_fim_hora ?? null,
      daily_cap: entrada.teto_diario ?? null,
      hourly_cap: entrada.teto_horario ?? null,
      speed: speedToDb[speed.velocidade] ?? speed.velocidade,
      split_messages: entrada.split_messages ?? false,
      pipeline_id: entrada.pipeline_id ?? null,
      stage_id: entrada.stage_id ?? null,
      agent_id: entrada.agent_id ?? null,
      created_by: user.id,
    })
    .select(LIST_COLUMNS)
    .single();
  if (error || !data) {
    return fail("internal_error", error?.message ?? t("Couldn't create the campaign."), 500, {
      requestId,
    });
  }

  const created = data as unknown as { id: string };
  // An email campaign has no number (the schema already refused `channel_session_ids`
  // together with `canal: email`), so the pool only exists on the WhatsApp path.
  if ((entrada.channel_session_ids ?? []).length > 0 && entrada.channel_session_id) {
    // Pool failure does NOT roll back creation: the campaign exists and sends through the
    // primary channel.
    try {
      await writePool(supabase, {
        organizationId: org.orgId,
        campanhaId: created.id,
        principal: entrada.channel_session_id,
        extras: entrada.channel_session_ids ?? [],
      });
    } catch {
      // The actual text has already gone to the Supabase log; the screen shows the saved pool
      // when it reloads, which is the source of truth.
    }
  }

  void audit({
    action: "campaign.created",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "campaign",
    resourceId: created.id,
    requestId,
    metadata: {
      base_legal: entrada.base_legal,
      numeros: 1 + (entrada.channel_session_ids ?? []).length,
      modo: conteudo.modo,
      ...(conteudo.colunas.provider_template_name ? { modelo: conteudo.colunas.provider_template_name } : {}),
    },
  });

  return ok(data, { requestId, status: 201 });
}
