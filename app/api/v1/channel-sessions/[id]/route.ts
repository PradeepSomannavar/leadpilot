import { requireSupportWrite } from "@/lib/impersonate/support";
/** GET /api/v1/channel-sessions/[id] — health check AO VIVO de um canal. */
import { assertWahaConnectionIdle, ChannelConnectionError } from "@/lib/channels/connect-waha";
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { ok, fail } from "@/lib/api/wrappers";
import { loadAuthUser, mfaEmDivida } from "@/lib/auth/server";
import { orgAtivaDaApi, requireRole } from "@/lib/auth/require-role";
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
 * O que a exclusão deste canal vai fazer, e ao custo de quê — para o diálogo
 * poder dizer a verdade ANTES do clique.
 */
export interface ChannelDeletionImpact {
  /** `delete` apaga a linha; `archive` esconde o canal e preserva tudo abaixo. */
  outcome: "delete" | "archive";
  /**
   * Referências com ON DELETE RESTRICT: o Postgres RECUSA apagar a linha
   * enquanto elas existirem.
   */
  history: {
    conversations: number;
    messages: number;
    agent_versions: number;
    /**
     * Chamadas de voz (migration 0232). Entra em `history`, e não em
     * `configuration`, porque é REGISTRO do que aconteceu com pessoas — não …
     */
    voice_calls: number;
  };
  /**
   * Referências com ON DELETE CASCADE que NÃO são estado de runtime: sumiriam em
   * silêncio junto com a linha.
   */
  configuration: { ai_routers: number; channel_knobs: number; before_send_traces: number };
}

/** Tabelas que apontam para `channel_sessions` e cujo conteúdo decide o desfecho. */
type DependentTable =
  | "conversations"
  | "messages"
  | "ai_agent_versions"
  | "voice_calls"
  | "ai_routers"
  | "channel_knobs"
  | "before_send_traces";

/**
 * Conta tudo que está pendurado no canal, com o CLIENTE ADMIN e filtro explícito
 * de organização.
 */
async function loadDeletionImpact(
  orgId: string,
  channelSessionId: string,
): Promise<ChannelDeletionImpact> {
  const admin = createAdminClient();
  // `select("*")` com `head` não devolve linha nenhuma — só o contador. Pedir uma
  // coluna concreta quebraria em `channel_knobs`, cuja chave é (org, sessão):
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
  const active = await orgAtivaDaApi(user, requestId);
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
  // Canal oficial não tem sessão no transporte para consultar — `waha_session_name`
  // é NULL nele por CHECK, e perguntar assim mesmo pediria `/api/sessions/null`.
  const sessionName =
    session.provider === CHANNEL_PROVIDER_WAHA ? session.waha_session_name : null;
  if (!waha || !sessionName) {
    // Nada a checar ao vivo (transporte fora do ar, ou canal que não vive nele):
    // devolve o que está no DB, sinalizando que o estado não foi confirmado agora.
    return ok(withImpact({ ...session, waha_configured: false }), { requestId });
  }

  let liveStatus = session.status as string;
  let phoneNumber = session.phone_number as string | null;
  try {
    const remote = await waha.getVerifiedSession(sessionName);
    liveStatus = remote?.status ?? "STOPPED";
    // O número vem do JID (`<phone>@c.us`), e a regra de quando ele VALE mora
    // em `numeroObservadoDaSessao` — inclusive por que não basta gravar sempre. …
    phoneNumber = numeroObservadoDaSessao({
      jid: typeof remote?.me?.id === "string" ? remote.me.id : null,
      statusAoVivo: liveStatus,
      gravado: phoneNumber,
    });
  } catch {
    return fail("connection_status_failed", "Couldn't check the connection. Try again.", 502, { requestId });
  }

  // Sincroniza o DB: sempre carimba o health check; atualiza status/telefone só se válido.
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
    // 23505 aqui só pode ser a trava de número único (0106): ESTE número já está
    // ligado em OUTRO canal ativo da org.
    if (syncErr.code !== "23505") {
      return fail("internal_error", syncErr.message, 500, { requestId });
    }
    phoneConflict = true;
    phoneNumber = session.phone_number as string | null;
    const { phone_number: _descartado, semTelefone: withoutPhone } = patch;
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
      /** Verdadeiro = o número lido no canal já pertence a outro canal ativo desta org. */
      phone_number_conflict: phoneConflict,
    }),
    { requestId },
  );
}

/** DELETE /api/v1/channel-sessions/[id] — remove um canal da Central de Conexões. */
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
  if (await mfaEmDivida()) return fail("mfa_required", "Confirm two-step verification.", 403, { requestId });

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

  /** O que terminou sendo a devolução do webhook do número à Meta (issue #1334). */
  let webhookOverride: "desfeito" | "sem_credencial" | "falhou" = "sem_credencial";

  /**
   * O que terminou sendo a assinatura de webhook no Zernio (issue #2419).
   * Fica declarado fora dos ramos pelo mesmo motivo:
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
    // A assinatura no Zernio é por chave, não por conta. Daqui para baixo a rota
    // arquiva a linha e rotaciona o `webhook_path_token`:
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

    // A URL antiga precisa virar 404, como no `disconnect`: rotaciona o token
    // DEPOIS de apagar a assinatura, que pode ter sido achada pela URL dele. …
    patch.webhook_path_token = randomUUID().replace(/-/g, "");
  } else if (session.provider === BOT_CHANNEL_PROVIDER) {
    // O robô de mensagens (#3486): o webhook dele aponta para esta instalação.
    // Apaga lá ANTES do patch, que gira o token do caminho;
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
    // A conexão por um clique pôs o perfil da organização no webhook ÚNICO da
    // instalação e conectou o número na conta DELA;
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
    // Conectar o canal oficial aponta o webhook DESTE número
    // (`meta_phone_number_id`) para a URL desta instalação, no app da Meta …
    if (session.meta_token_encrypted && session.meta_phone_number_id) {
      try {
        const token = await decryptWebhookSecret(
          createAdminClient(),
          session.meta_token_encrypted,
        );
        if (!token) {
          // Credencial ilegível (cifra de outro ambiente, por exemplo): sem token
          // não há como falar com a Meta pela linha.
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

    // Revogação do canal oficial: a credencial some e a URL do webhook muda, então
    // o que a plataforma tem configurado do outro lado deixa de valer.
    patch.meta_token_encrypted = null;
    patch.webhook_path_token = randomUUID().replace(/-/g, "");
  }

  // A linha da conexão pela instalação só é arquivada ou apagada pelo service
  // role (gatilho da migration 9093):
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

  // Arquivar/excluir tira o ÚNICO emissor que existia: a sessão que manda
  // `session.status` para `sincronizarSaudeDaConexao` — e, no arquivamento, a …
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

  // Mesma razão e mesma régua do bloco acima: arquivar/excluir tira o emissor.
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
