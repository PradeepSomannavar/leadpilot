/**
 * GET   /api/v1/campaigns/:id — the campaign, with snapshot counts.
 * PATCH /api/v1/campaigns/:id — edits the DRAFT.
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { carregarCampanha } from "@/lib/campanhas/acoes";
import { ehEditavel, ehTerminal } from "@/lib/campanhas/maquina-de-estados";
import { gravarPool, lerPoolExtra } from "@/lib/campanhas/pool-de-numeros";
import {
  decidirConteudo,
  decidirVelocidade,
  fraseDaRecusa,
  lerModoDoCanal,
} from "@/lib/campanhas/conteudo-do-canal";
import { variaveisDaCampanhaSchema } from "@/lib/campanhas/modelo";
import { editarCampanhaSchema } from "@/lib/campanhas/schemas";
import { ehVelocidadeDaCampanha } from "@/lib/campanhas/tipos";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const COLUMNS =
  "id, name, description, status, channel_session_id, message_body, base_legal, lia_ref, " +
  "audience_filter, audience_version, content_version, snapshot_total, snapshot_eligible, " +
  "snapshot_excluded, scheduled_at, prepared_at, started_at, paused_at, completed_at, " +
  "cancelled_at, failure_code, failure_detail, intervalo_segundos, janela_inicio_hora, janela_fim_hora, " +
  "teto_diario, teto_horario, pipeline_id, stage_id, agent_id, created_at, created_by, " +
  "message_mode, provider_template_name, provider_template_language, provider_template_variables, velocidade, " +
  "provider_broadcast_id, split_messages";

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "campaigns" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { id } = await ctx.params;

  const supabase = await createClient();
  const { data } = await supabase
    .from("campaigns")
    .select(COLUMNS)
    .eq("organization_id", authz.org.orgId)
    .eq("id", id)
    .maybeSingle();
  if (!data) return fail("campanha_nao_encontrada", t("Campaign not found."), 404, { requestId });

  // The pool comes with it: the screen needs it to show how many numbers the
  // campaign uses, and a second request would be an unnecessary round trip.
  const extras = await lerPoolExtra(createAdminClient(), authz.org.orgId, id);
  return ok({ ...(data as object), channel_session_ids: extras }, { requestId });
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "campaigns" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { id } = await ctx.params;

  const parsed = editarCampanhaSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid data."), 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }
  const entrada = parsed.data;

  // ADMIN client for writes (see the comment in `campaigns/route.ts`): the role
  // `authenticated` has only SELECT.
  const supabase = createAdminClient();
  const loaded = await carregarCampanha(supabase, authz.org.orgId, id);
  if (!loaded.ok) {
    return fail(loaded.codigo, t(loaded.mensagem), loaded.status, { requestId });
  }
  const campaign = loaded.campanha;

  // ═══ Two field classes, two permissions ═══
  const PACING_FIELDS = [
    "channel_session_ids",
    "intervalo_segundos",
    "janela_inicio_hora",
    "janela_fim_hora",
    "teto_diario",
    "teto_horario",
    "velocidade",
    "split_messages",
  ] as const;
  const changesContent = Object.entries(entrada).some(
    ([field, value]) =>
      value !== undefined && !(PACING_FIELDS as readonly string[]).includes(field),
  );

  if (ehTerminal(campaign.status)) {
    return fail(
      "campanha_nao_editavel",
      t("A completed or canceled campaign can't change anymore. Duplicate it to send again."),
      409,
      { requestId },
    );
  }
  if (changesContent && !ehEditavel(campaign.status)) {
    return fail(
      "campanha_nao_editavel",
      t("Only a draft can have its text and audience changed. You can adjust the pace at any time."),
      409,
      { requestId },
    );
  }

  const baseLegal = entrada.base_legal ?? campaign.base_legal;
  const liaRef = entrada.lia_ref === undefined ? campaign.lia_ref : entrada.lia_ref;
  if (baseLegal === "legitimate_interest" && (liaRef ?? "").trim() === "") {
    return fail(
      "campanha_base_legal_invalida",
      t("Legitimate interest requires the assessment reference (LIA)."),
      422,
      { requestId },
    );
  }

  const change: Record<string, unknown> = { updated_by: authz.user.id };
  for (const field of [
    "name",
    "description",
    "message_body",
    "audience_filter",
    "intervalo_segundos",
    "janela_inicio_hora",
    "janela_fim_hora",
    "teto_diario",
    "teto_horario",
    "split_messages",
    "channel_session_id",
    "pipeline_id",
    "stage_id",
    "agent_id",
  ] as const) {
    if (entrada[field] !== undefined) change[field] = entrada[field];
  }
  if (entrada.base_legal !== undefined) change.base_legal = entrada.base_legal;
  if (entrada.lia_ref !== undefined) change.lia_ref = entrada.lia_ref;
  // Changing the TEXT increments the content version: that is what the recipient carries,
  // and what tells us whether the prepared message is today's message.
  if (entrada.message_body !== undefined && entrada.message_body !== campaign.message_body) {
    change.content_version = campaign.content_version + 1;
  }

  // ═══ Content follows what the number accepts (migration 0710) ═══
  const touchesContent = (
    [
      "channel_session_id",
      "channel_session_ids",
      "message_mode",
      "email_subject",
      "provider_template_name",
      "provider_template_language",
      "provider_template_variables",
    ] as const
  ).some((field) => entrada[field] !== undefined);
  if (touchesContent) {
    const targetChannel = entrada.channel_session_id ?? campaign.channel_session_id;
    const channel = await lerModoDoCanal(supabase, authz.org.orgId, targetChannel);
    if (!channel.existe) {
      return fail(
        "campanha_canal_indisponivel",
        t("Choose a WhatsApp connection from this organization."),
        409,
        { requestId },
      );
    }
    const switchedNumber = targetChannel !== campaign.channel_session_id;
    const previous = <T,>(next: T | undefined, old: T): T | null =>
      next !== undefined ? next : switchedNumber ? null : old;
    const previousVariables = variaveisDaCampanhaSchema.safeParse(campaign.provider_template_variables ?? {});
    const decisao = await decidirConteudo(supabase, {
      organizationId: authz.org.orgId,
      channelSessionId: targetChannel,
      extras: entrada.channel_session_ids ?? (await lerPoolExtra(supabase, authz.org.orgId, id)),
      modoDoCanal: channel.modo,
      pedido: {
        message_mode: entrada.message_mode,
        email_subject: previous(entrada.email_subject, campaign.email_subject),
        provider_template_name: previous(entrada.provider_template_name, campaign.provider_template_name),
        provider_template_language: previous(entrada.provider_template_language, campaign.provider_template_language),
        provider_template_variables:
          entrada.provider_template_variables ??
          (switchedNumber || !previousVariables.success ? {} : previousVariables.data),
      },
    });
    if (!decisao.ok) {
      return fail(decisao.codigo, t(decisao.mensagem), decisao.status, { requestId });
    }
    Object.assign(change, decisao.colunas);
    if (decisao.modo === "template") change.message_body = null;
    // For email, the saved body is what the check trimmed — the same function
    // used by the UI (`conferirConteudoDeEmail`).
    if (decisao.conteudoDeEmail) change.message_body = decisao.conteudoDeEmail.corpo;
    // Changing the template, map, subject, or email body means changing the text:
    // increment the content version.
    const templateChanged =
      decisao.colunas.provider_template_name !== campaign.provider_template_name ||
      decisao.colunas.provider_template_language !== campaign.provider_template_language ||
      decisao.colunas.email_subject !== campaign.email_subject ||
      (decisao.conteudoDeEmail !== undefined &&
        decisao.conteudoDeEmail.corpo !== (campaign.message_body ?? "").trim()) ||
      JSON.stringify(decisao.colunas.provider_template_variables) !==
        JSON.stringify(campaign.provider_template_variables ?? {});
    if (templateChanged && change.content_version === undefined) {
      change.content_version = campaign.content_version + 1;
    }
  }

  // ═══ Speed follows the content (migrations 0711 and 0712) ═══
  // Fast and broadcast only with a template. Requested on a QR number,
  if (entrada.velocidade !== undefined || touchesContent) {
    const targetChannel =
      (change.channel_session_id as string | null | undefined) ?? campaign.channel_session_id;
    const channel = await lerModoDoCanal(supabase, authz.org.orgId, targetChannel);
    const variables = variaveisDaCampanhaSchema.safeParse(
      change.provider_template_variables ?? campaign.provider_template_variables ?? {},
    );
    const speed = decidirVelocidade({
      pedida: entrada.velocidade,
      atual: ehVelocidadeDaCampanha(campaign.velocidade) ? campaign.velocidade : "gradual",
      modo: (() => {
        const modo = change.message_mode ?? campaign.message_mode;
        return modo === "template" ? "template" : modo === "email" ? "email" : "text";
      })(),
      transmissao: channel.existe && channel.transmissao,
      variaveis: variables.success ? variables.data : {},
    });
    if (!speed.ok) {
      return fail(speed.codigo, fraseDaRecusa(speed, t), speed.status, { requestId });
    }
    // The list has already been delivered to the provider: changing the speed now would leave recipients
    // on it without anyone tracking the report. Cancel to stop it.
    if (campaign.provider_broadcast_id && speed.velocidade !== campaign.velocidade) {
      return fail(
        "campanha_transmissao_entregue",
        t("The list has already been delivered to the provider by broadcast. To stop sending, cancel the campaign."),
        409,
        { requestId },
      );
    }
    change.velocidade = speed.velocidade;
  }

  // Compare-and-set pins the state that was CHECKED above — not the literal
  // `draft`:
  const { data, error } = await supabase
    .from("campaigns")
    .update(change)
    .eq("organization_id", authz.org.orgId)
    .eq("id", id)
    .eq("status", campaign.status)
    .select(COLUMNS)
    .maybeSingle();
  if (error) return fail("internal_error", error.message, 500, { requestId });
  if (!data) {
    return fail(
      "campanha_nao_editavel",
      t("The campaign's status changed while this edit was being saved. Reload the screen."),
      409,
      { requestId },
    );
  }

  if (entrada.channel_session_ids !== undefined) {
    const r = await gravarPool(supabase, {
      organizationId: authz.org.orgId,
      campanhaId: id,
      principal: (data as unknown as { channel_session_id: string }).channel_session_id,
      extras: entrada.channel_session_ids,
    });
    if (!r.ok) {
      return fail(
        "campanha_canal_indisponivel",
        t("One of the chosen numbers isn't a connection of this organization."),
        409,
        { requestId },
      );
    }
  }

  // Editing a draft is NOT audited: nothing has gone out, and auditing every keystroke would fill the
  // log with events that have no consequence. State changes are what get audited.
  return ok({ ...(data as object), channel_session_ids: await lerPoolExtra(supabase, authz.org.orgId, id) }, { requestId });
}
