import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/channel-sessions/[id]/reconnect — reconecta um canal caído. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { assertWahaConnectionIdle, ChannelConnectionError, renomearSessaoParaOTeto } from "@/lib/channels/connect-waha";
import { lerGuardarHistorico } from "@/lib/channels/acervo-do-historico";
import { nomeDaSessaoCabeNoWaha, podeRenomearSessaoDoWaha } from "@/lib/channels/nome-da-sessao";
import { createAdminClient } from "@/lib/supabase/admin";
import { sincronizarRecebimentoDeGrupos } from "@/lib/grupos/sincronizar-filtro";
import { mfaEmDivida } from "@/lib/auth/server";
import { audit } from "@/lib/audit";
import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { ARCHIVED_AT, queryTolerantToMissingArchived } from "@/lib/channels/archived";
import { createClient } from "@/lib/supabase/server";
import { getWahaClient, wahaFriendlyError } from "@/lib/waha/client";
import { traduzir } from "@/lib/i18n/dicionario";
import { traduzirLimiteDoPlano } from "@/lib/cobranca/limites";

export const dynamic = "force-dynamic";

const reconnectSchema = z.object({ force: z.boolean().optional() });

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await params;

  let rawBody: unknown = {};
  try {
    rawBody = await req.json();
  } catch {
    rawBody = {};
  }
  const parsedBody = reconnectSchema.safeParse(rawBody ?? {});
  const force = parsedBody.success ? (parsedBody.data.force ?? false) : false;

  const authz = await requireRole("admin", {
    requestId,
    resource: "channel_sessions",
    allowPlatformAdmin: true,
  });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { user, org: activeOrg } = authz;
  if (await mfaEmDivida()) return fail("mfa_required", "Confirm two-step verification.", 403, { requestId });

  const supabase = await createClient();
  const buscar = (colunas: string) =>
    supabase
      .from("channel_sessions")
      .select(colunas)
      .eq("organization_id", activeOrg.orgId)
      .eq("id", id)
      .maybeSingle();
  // Tolerante à coluna ausente: num clone sem a migration 0106 nada está
  // arquivado, e exigir a coluna aqui derrubaria a reconexão inteira — que é o …
  const { data: sessionRaw } = await queryTolerantToMissingArchived(
    () => buscar(`id, waha_session_name, status, phone_number, metadata, ${ARCHIVED_AT}`),
    () => buscar("id, waha_session_name, status, phone_number, metadata"),
  );
  const session = sessionRaw as {
    id: string;
    waha_session_name: string | null;
    status?: string | null;
    phone_number?: string | null;
    archived_at?: string | null;
    metadata?: Record<string, unknown> | null;
  } | null;
  if (!session) return fail("not_found", t("Channel not found."), 404, { requestId });
  if (session.archived_at) {
    return fail(
      "channel_archived",
      t("This number was removed from the Connections Center — reconnecting won't bring it back. Connect a number to resume support."),
      409,
      { requestId },
    );
  }
  // O nome da sessão é NULL no canal oficial, e o CHECK
  // `channel_sessions_provider_ref_check` garante que só nele.
  const nomeSessao = session.waha_session_name;
  if (!nomeSessao) {
    return fail(
      "channel_without_session",
      t("This is the official channel (platform API): it has no WhatsApp session to restart. If it stopped delivering, update the credential on the official channel screen."),
      422,
      { requestId },
    );
  }

  const waha = getWahaClient();
  if (!waha) {
    return fail(
      "waha_not_configured",
      t("WhatsApp (WAHA) isn't configured in this environment: WAHA_API_BASE_URL and/or WAHA_API_KEY are missing. Configure them and try again."),
      503,
      { requestId },
    );
  }

  // Reconectar com um nome fora do teto do WAHA é pedir 400 três vezes seguidas
  // (stop, logout, start). Mesma fronteira do caminho de conectar:
  let nomeParaOTransporte = nomeSessao;
  if (!nomeDaSessaoCabeNoWaha(nomeSessao)) {
    if (!podeRenomearSessaoDoWaha(session)) {
      return fail(
        "connection_session_name_too_long",
        t("This connection's identifier exceeds the limit WhatsApp accepts and can't be changed without disconnecting the number. Contact support before reconnecting."),
        409,
        { requestId },
      );
    }
    try {
      nomeParaOTransporte = await renomearSessaoParaOTeto(createAdminClient(), {
        id: session.id, organization_id: activeOrg.orgId, waha_session_name: nomeSessao,
      });
    } catch {
      return fail(
        "connection_session_name_too_long",
        t("This connection's identifier exceeds the limit WhatsApp accepts and couldn't be fixed right now. Try again in a moment."),
        409,
        { requestId },
      );
    }
  }

  try {
    await assertWahaConnectionIdle(createAdminClient(), activeOrg.orgId, id);
    // A linha morta e sem número não ocupa vaga do plano (0809); revivê-la volta
    // a ocupar.
    const vaga = await createAdminClient().rpc("fn_vaga_ao_reviver_canal", { p_org: activeOrg.orgId, p_canal: id });
    if (vaga.error) {
      const limite = traduzirLimiteDoPlano(vaga.error, authz.user.idioma);
      if (limite) return fail(limite.code, limite.message, 409, { requestId, details: limite.details });
      return fail("internal_error", t("We couldn't complete the connection. Try again."), 500, { requestId });
    }
    await waha.stopSession(nomeParaOTransporte);
    // Só no modo forçado: descartar a credencial é irreversível — obriga a
    // reescanear o QR mesmo que ela ainda estivesse boa.
    if (force) await waha.logoutSession(nomeParaOTransporte);
    // Com a opção de acervo ligada nesta conexão, o start também converge o
    // store (num número já pareado, guarda daqui em diante).
    const opcoesAcervo = lerGuardarHistorico(session.metadata) ? { guardarHistorico: true } : undefined;
    const remote = (await (opcoesAcervo
      ? waha.startSession(nomeParaOTransporte, opcoesAcervo)
      : waha.startSession(nomeParaOTransporte))) as { status?: string };
    const nextStatus = remote.status ?? "STARTING";
    const patch = { status: nextStatus, status_reason: null, last_status_change_at: new Date().toISOString(), consecutive_health_fails: 0 };
    const { error: syncError } = await supabase.from("channel_sessions").update(patch).eq("organization_id", activeOrg.orgId).eq("id", id);

    if (syncError) throw new Error("connection_sync_failed");

    // A sessão recriada (volume do WAHA perdido, logout forçado) nasce ignorando
    // grupos, mas o banco pode ter grupos LIGADOS neste número.
    await sincronizarRecebimentoDeGrupos(
      createAdminClient(),
      (ref, receber) => waha.definirRecebimentoDeGrupos(ref, receber),
      { organizationId: activeOrg.orgId, channelSessionId: id, sessionRef: nomeParaOTransporte },
    );

    void audit({
      action: "channel.reconnected",
      actorUserId: user.id,
      organizationId: activeOrg.orgId,
      resourceType: "channel_session",
      resourceId: id,
      requestId,
      metadata: { waha_session_name: nomeParaOTransporte, force },
    });

    return ok({ id, status: nextStatus, force }, { requestId });
  } catch (err) {
    if (err instanceof ChannelConnectionError) return fail(err.code, "A connection is in progress. Wait and try again.", err.status, { requestId });
    await supabase.from("channel_sessions").update({ status: "FAILED", status_reason: "connection_repair_required", last_status_change_at: new Date().toISOString() })
      .eq("organization_id", activeOrg.orgId).eq("id", id);
    return fail("waha_error", wahaFriendlyError(err), 502, { requestId });
  }
}
