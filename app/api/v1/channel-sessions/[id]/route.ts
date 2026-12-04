import { requireSupportWrite } from "@/lib/impersonate/support";
/** GET /api/v1/channel-sessions/[id] — a LIVE channel health check. */
import { assertWahaConnectionIdle, ChannelConnectionError } from "@/lib/channels/connect-waha";
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { ok, fail } from "@/lib/api/wrappers";
import { loadAuthUser, isMfaOutstanding } from "@/lib/auth/server";
import { apiActiveOrganization, requireRole } from "@/lib/auth/require-role";
import { CHANNEL_PROVIDER_SOCIAL, CHANNEL_PROVIDER_WAHA } from "@/lib/channels/capabilities";
import { BOT_CHANNEL_PROVIDER, desligarRoboNoFornecedor } from "@/lib/channels/bot/connect";
import { PARTNER_CHANNEL_PROVIDER, desfazerNoProvedor } from "@/lib/channels/connect";
import { resolverSaudeDaConexaoRemovida } from "@/lib/channels/health";
import { sincronizarAvisoDePausa } from "@/lib/channels/central-de-pausa";
import { desfazerWebhookDoNumero } from "@/lib/channels/meta/webhook-override";
import { numeroObservadoDaSessao } from "@/lib/channels/numero-observado";
import { apagarAssinaturaSocial } from "@/lib/channels/social/store";
import { isChannelStatus } from "@/lib/schemas/channels";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { getWahaClient, wahaFriendlyError } from "@/lib/waha/client";
import { traduzir } from "@/lib/i18n/dicionario";
import { logger } from "@/lib/logger";
import { decryptWebhookSecret } from "@/lib/webhooks/secrets";

export const dynamic = "force-dynamic";

/**
 * What deleting this channel will do, and at what cost — so the dialog
 * can tell the truth BEFORE the click.
 */
export interface ChannelDeletionImpact {
  /** `delete` removes the row; `archive` hides the channel and preserves everything below. */
  outcome: "delete" | "archive";
  /**
   * References with ON DELETE RESTRICT: Postgres REFUSES to delete the row
   * while they exist.
   */
  history: {
    conversations: number;
    messages: number;
    agent_versions: number;
    /**
     * Voice calls (migration 0232). Included in `history`, not
     * `configuration`, because they are a RECORD of what happened with people — not …
     */
    voice_calls: number;
  };
  /**
   * References with ON DELETE CASCADE that are NOT runtime state: they would silently
   * disappear along with the row.
   */
  configuration: { ai_routers: number; channel_knobs: number; before_send_traces: number };
}

/** Tables that reference `channel_sessions` and whose contents determine the outcome. */
type DependentTable =
  | "conversations"
  | "messages"
  | "ai_agent_versions"
  | "voice_calls"
  | "ai_routers"
  | "channel_knobs"
  | "before_send_traces";

/**
 * Counts everything attached to the channel, using the ADMIN CLIENT and an explicit
 * organization filter.
 */
async function loadDeletionImpact(
  orgId: string,
  channelSessionId: string,
): Promise<ChannelDeletionImpact> {
  const admin = createAdminClient();
  // `select("*")` with `head` returns no rows — only the count. Requesting a
  // concrete column would break on `channel_knobs`, whose key is (organization, session):
  const count = async (table: DependentTable): Promise<number> => {
    const { count: n } = await admin
      .from(table)
      .select("*", { count: "exact", head: true })
      .eq("organization_id", orgId)
      .eq("channel_session_id", channelSessionId);
    return n ?? 0;
  };

  const [conversations, messages, agentVersions, voiceCalls, routers, knobs, traces] =
    await Promise.all([
      count("conversations"),
      count("messages"),
      count("ai_agent_versions"),
      count("voice_calls"),
      count("ai_routers"),
      count("channel_knobs"),
      count("before_send_traces"),
    ]);

  const history = {
    conversations,
    messages,
    agent_versions: agentVersions,
    voice_calls: voiceCalls,
  };
  const configuration = {
    ai_routers: routers,
    channel_knobs: knobs,
    before_send_traces: traces,
  };
  const nada =
    Object.values(history).every((n) => n === 0) &&
    Object.values(configuration).every((n) => n === 0);

  return { outcome: nada ? "delete" : "archive", history, configuration };
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const { id } = await params;

  const user = await loadAuthUser();
  if (!user) return fail("unauthenticated", "Auth required.", 401, { requestId });
  const active = await apiActiveOrganization(user, requestId);
  if (!active.ok) return active.response;
  const activeOrg = active.org;
  if (!activeOrg) return fail("forbidden_tenant", "No active organization.", 403, { requestId });

  const supabase = await createClient();
  const { data: session } = await supabase
    .from("channel_sessions")
    .select("id, provider, waha_session_name, display_name, phone_number, status")
    .eq("organization_id", activeOrg.orgId)
    .eq("id", id)
    .maybeSingle();
  if (!session) return fail("not_found", "Channel not found.", 404, { requestId });

  const impact =
    req.nextUrl.searchParams.get("impact") === "1"
      ? await loadDeletionImpact(activeOrg.orgId, id)
      : null;
  const withImpact = <T extends object>(body: T): T & { deletion_impact?: ChannelDeletionImpact } =>
    impact ? { ...body, deletion_impact: impact } : body;

  if (user.support?.access_mode === "support_readonly") return ok(withImpact({ ...session, waha_configured: false }), { requestId });
  const waha = getWahaClient();
  // An official channel has no transport session to query — `waha_session_name`
  // is NULL by CHECK, and asking anyway would request `/api/sessions/null`.
  const sessionName =
    session.provider === CHANNEL_PROVIDER_WAHA ? session.waha_session_name : null;
  if (!waha || !sessionName) {
    // Nothing to check live (transport offline, or a channel that does not live there):
    // return the database value, signaling that the state has not been confirmed now.
    return ok(withImpact({ ...session, waha_configured: false }), { requestId });
  }

  let liveStatus = session.status as string;
  let phoneNumber = session.phone_number as string | null;
  try {
    const remote = await waha.getVerifiedSession(sessionName);
    liveStatus = remote?.status ?? "STOPPED";
    // The number comes from the JID (`<phone>@c.us`), and the rule for when it is VALID lives
    // in `numeroObservadoDaSessao` — including why it cannot simply always be saved. …
    phoneNumber = numeroObservadoDaSessao({
      jid: typeof remote?.me?.id === "string" ? remote.me.id : null,
      statusAoVivo: liveStatus,
      gravado: phoneNumber,
    });
  } catch {
    return fail("connection_status_failed", "Couldn't check the connection. Try again.", 502, { requestId });
  }

  // Sync the database: always record the health check; update status/phone only if valid.
  const checkedAt = new Date().toISOString();
  const patch: Record<string, unknown> = { last_health_check_at: checkedAt };
  if (isChannelStatus(liveStatus) && liveStatus !== session.status) {
    patch.status = liveStatus;
    patch.last_status_change_at = checkedAt;
  }
  if (phoneNumber && phoneNumber !== session.phone_number) patch.phone_number = phoneNumber;

  const save = (body: Record<string, unknown>) =>
    supabase
      .from("channel_sessions")
      .update(body)
      .eq("organization_id", activeOrg.orgId)
      .eq("id", id);

  let phoneConflict = false;
  const { error: syncErr } = await save(patch);
  if (syncErr) {
    // 23505 here can only be the unique-number guard (0106): THIS number is already
    // connected to ANOTHER active channel in the organization.
    if (syncErr.code !== "23505") {
      return fail("internal_error", syncErr.message, 500, { requestId });
    }
    phoneConflict = true;
    phoneNumber = session.phone_number as string | null;
    const { phone_number: _discarded, ...withoutPhone } = patch;
    const { error: retryErr } = await save(withoutPhone);
    if (retryErr) return fail("internal_error", retryErr.message, 500, { requestId });
  }

  return ok(
    withImpact({
      id: session.id,
      waha_session_name: session.waha_session_name,
      display_name: session.display_name,
      phone_number: phoneNumber,
      status: liveStatus,
      last_health_check_at: checkedAt,
      waha_configured: true,
      /** True = the number read from the channel already belongs to another active channel in this organization. */
      phone_number_conflict: phoneConflict,
    }),
    { requestId },
  );
}

/** DELETE /api/v1/channel-sessions/[id] — removes a channel from the Connections center. */
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await params;

  const authz = await requireRole("admin", {
    requestId,
    resource: "channel_sessions",
    allowPlatformAdmin: true,
  });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { user, org: activeOrg } = authz;
  if (await isMfaOutstanding()) return fail("mfa_required", "Confirm two-step verification.", 403, { requestId });

  const supabase = await createClient();
  const { data: session } = await supabase
    .from("channel_sessions")
    .select(
      "id, provider, waha_session_name, display_name, phone_number, meta_phone_number_id, meta_token_encrypted, zernio_credencial_da_instalacao",
    )
    .eq("organization_id", activeOrg.orgId)
    .eq("id", id)
    .maybeSingle();
  if (!session) return fail("not_found", t("Channel not found."), 404, { requestId });

  const impact = await loadDeletionImpact(activeOrg.orgId, id);
  const archive = impact.outcome === "archive";

  const now = new Date().toISOString();
  const patch: Record<string, unknown> = {
    archived_at: now,
    status: "STOPPED",
    last_status_change_at: now,
  };

  /** What became of returning the number's webhook to Meta (issue #1334). */
  let webhookOverride: "desfeito" | "sem_credencial" | "falhou" = "sem_credencial";

  /**
   * What became of the Zernio webhook subscription (issue #2419).
   * Declared outside the branches for the same reason:
   */
  let socialWebhook: "apagada" | "sem_integracao" | "falhou" | "nao_social" = "nao_social";
  let partner: "desfeito" | "nada_a_desfazer" | "sem_credencial" | "falhou" | "nao_parceiro" = "nao_parceiro";
  let bot: "desfeito" | "sem_credencial" | "falhou" | "nao_robo" = "nao_robo";

  if (session.provider === CHANNEL_PROVIDER_WAHA) {
    const waha = getWahaClient();
    if (!waha) {
      return fail(
        "waha_not_configured",
        t("WhatsApp (WAHA) isn't configured in this environment (WAHA_API_BASE_URL and/or WAHA_API_KEY are missing) — without it, the number can't be disconnected from the device."),
        503,
        { requestId },
      );
    }
    try {
      await assertWahaConnectionIdle(createAdminClient(), activeOrg.orgId, id);
      await waha.logoutSession(session.waha_session_name as string);
      await waha.deleteSession(session.waha_session_name as string);
    } catch (err) {
      if (err instanceof ChannelConnectionError) return fail(err.code, "A connection is in progress. Wait and try again.", err.status, { requestId });
      await supabase.from("channel_sessions").update({ status: "FAILED", status_reason: "connection_repair_required", last_status_change_at: now })
        .eq("organization_id", activeOrg.orgId).eq("id", id);
      return fail("waha_error", wahaFriendlyError(err), 502, { requestId });
    }
  } else if (session.provider === CHANNEL_PROVIDER_SOCIAL) {
    // The Zernio subscription is keyed by key, not account. From here down, the route
    // archives the row and rotates `webhook_path_token`:
    try {
      socialWebhook = await apagarAssinaturaSocial(createAdminClient(), activeOrg.orgId, id);
    } catch (err) {
      socialWebhook = "falhou";
      logger.warn("Falha ao apagar a assinatura do webhook social no Zernio", {
        requestId,
        channel_session_id: id,
        organization_id: activeOrg.orgId,
        erro: err instanceof Error ? err.message : String(err),
      });
    }

    // The old URL must return 404, as in `disconnect`: rotate the token
    // AFTER deleting the subscription, which may have been found using that URL. …
    patch.webhook_path_token = randomUUID().replace(/-/g, "");
  } else if (session.provider === BOT_CHANNEL_PROVIDER) {
    // The message bot (#3486): its webhook points to this installation.
    // Delete it there BEFORE the patch, which rotates the path token;
    try {
      bot = await desligarRoboNoFornecedor(createAdminClient(), activeOrg.orgId, id);
    } catch (err) {
      bot = "falhou";
      logger.warn("Falha ao apagar o webhook do robô no fornecedor", {
        requestId,
        channel_session_id: id,
        organization_id: activeOrg.orgId,
        erro: err instanceof Error ? err.message : String(err),
      });
    }
    patch.webhook_path_token = randomUUID().replace(/-/g, "");
  } else if (session.provider === PARTNER_CHANNEL_PROVIDER) {
    // One-click connection put the organization's profile on the installation's
    // SINGLE webhook and connected the number to ITS account;
    try {
      partner = await desfazerNoProvedor(createAdminClient(), activeOrg.orgId, id);
    } catch (err) {
      partner = "falhou";
      logger.warn("Falha ao desfazer a conexão no provedor parceiro", {
        requestId,
        channel_session_id: id,
        organization_id: activeOrg.orgId,
        erro: err instanceof Error ? err.message : String(err),
      });
      if (session.zernio_credencial_da_instalacao === true) {
        return fail(
          "upstream_unavailable",
          t("The provider didn't confirm the number's removal. The connection stays here: try deleting again in a few minutes."),
          502,
          { requestId },
        );
      }
    }
    patch.webhook_path_token = randomUUID().replace(/-/g, "");
  } else {
    // Connecting the official channel points THIS number's webhook
    // (`meta_phone_number_id`) to this installation's URL in the Meta app …
    if (session.meta_token_encrypted && session.meta_phone_number_id) {
      try {
        const token = await decryptWebhookSecret(
          createAdminClient(),
          session.meta_token_encrypted,
        );
        if (!token) {
          // Unreadable credential (for example, encrypted in another environment): without a token
          // there is no way to contact Meta using this row.
          logger.warn(
            "Canal oficial sem credencial legível — o override do webhook do número fica na Meta",
            {
              requestId,
              channel_session_id: id,
              organization_id: activeOrg.orgId,
              phone_number_id: session.meta_phone_number_id,
            },
          );
        } else {
          const outcome = await desfazerWebhookDoNumero({
            phoneNumberId: session.meta_phone_number_id,
            token,
          });
          if (outcome.ok) {
            webhookOverride = "desfeito";
          } else {
            webhookOverride = "falhou";
            logger.warn("A Meta recusou desfazer o override do webhook do número", {
              requestId,
              channel_session_id: id,
              organization_id: activeOrg.orgId,
              phone_number_id: session.meta_phone_number_id,
              etapa: outcome.etapa,
              motivo: outcome.motivo,
            });
          }
        }
      } catch (err) {
        webhookOverride = "falhou";
        logger.warn("Falha ao desfazer o override do webhook do número na Meta", {
          requestId,
          channel_session_id: id,
          organization_id: activeOrg.orgId,
          erro: err instanceof Error ? err.message : String(err),
        });
      }
    }

    // Official channel revocation: the credential disappears and the webhook URL changes, so
    // what the platform has configured on the other end is no longer valid.
    patch.meta_token_encrypted = null;
    patch.webhook_path_token = randomUUID().replace(/-/g, "");
  }

  // The installation-level connection row is only archived or deleted by the service
  // role (migration 9093 trigger):
  const writer =
    session.zernio_credencial_da_instalacao === true || "meta_token_encrypted" in patch
      ? createAdminClient()
      : supabase;
  if (archive) {
    const { error: archErr } = await writer
      .from("channel_sessions")
      .update(patch)
      .eq("organization_id", activeOrg.orgId)
      .eq("id", id);
    if (archErr) return fail("internal_error", archErr.message, 500, { requestId });
  } else {
    const { error: deleteError } = await writer
      .from("channel_sessions")
      .delete()
      .eq("organization_id", activeOrg.orgId)
      .eq("id", id);
    if (deleteError) return fail("internal_error", deleteError.message, 500, { requestId });
  }

  // Archiving/deleting removes the ONLY sender that existed: the session that sends
  // `session.status` to `sincronizarSaudeDaConexao` — and, when archiving, the …
  let closedAlerts: "resolvido" | "sem_mudanca" | "falhou" = "sem_mudanca";
  try {
    closedAlerts = await resolverSaudeDaConexaoRemovida(createAdminClient(), {
      id,
      organization_id: activeOrg.orgId,
      status: "STOPPED",
    });
  } catch (err) {
    closedAlerts = "falhou";
    logger.warn("Falha ao fechar os avisos de saúde da conexão removida", {
      requestId,
      channel_session_id: id,
      organization_id: activeOrg.orgId,
      erro: err instanceof Error ? err.message : String(err),
    });
  }

  // Same reason and same measure as the block above: archiving/deleting removes the sender.
  await sincronizarAvisoDePausa(
    createAdminClient(),
    { id, organization_id: activeOrg.orgId },
    { autor: (user.full_name ?? "").trim() || user.email || user.id, idioma: user.idioma },
  );

  void audit({
    action: archive ? "channel.archived" : "channel.deleted",
    actorUserId: user.id,
    organizationId: activeOrg.orgId,
    resourceType: "channel_session",
    resourceId: id,
    requestId,
    metadata: {
      waha_session_name: session.waha_session_name,
      phone_number: session.phone_number,
      provider: session.provider,
      avisos_fechados: closedAlerts,
      webhook_override: webhookOverride,
      social_webhook: socialWebhook,
      parceiro: partner,
      robo: bot,
      ...impact.history,
      ...impact.configuration,
    },
  });

  return ok({ id, archived: archive, impact }, { requestId });
}
