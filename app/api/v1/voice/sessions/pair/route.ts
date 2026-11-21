/**
 * POST /api/v1/voice/sessions/pair — inicia (ou reinicia) o pareamento de
 * chamada de voz WhatsApp da organização.
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import { exigirVozLigada } from "@/lib/voice/guarda";
import {
  getWacallsClient,
  wacallsFriendlyError,
  type WacallsClient,
  type WacallsSessionInfo,
} from "@/lib/wacalls/client";
import { nomeDaSessaoDeVoz } from "@/lib/wacalls/nome-da-sessao";

export const dynamic = "force-dynamic";

/**
 * O corpo não tem campos: `prepare_only`, da versão anterior, foi embora junto
 * com o passo que ele servia.
 */
const PareamentoSchema = z.object({});

/** Apaga a sessão que nunca pareou, tolerando que o WaCalls já não a conheça: */
/** O WaCalls conta como pareada a sessão com JID mesmo quando `paired` ainda não subiu. */
function pareadaNoWacalls(sessao: WacallsSessionInfo): boolean {
  return sessao.paired || !!sessao.jid;
}

async function descartarSessaoNaoPareada(wacalls: WacallsClient, sessionId: string): Promise<void> {
  try {
    await wacalls.deleteSession(sessionId);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!msg.startsWith("wacalls_404")) throw err;
  }
}

export async function POST(request: Request): Promise<Response> {
  // Acompanhamento administrativo somente-leitura não liga, não atende, não
  // desliga e não pareia: o efeito é do tenant, não de quem observa.
  const suporteNegado = await requireSupportWrite();
  if (suporteNegado) return suporteNegado;

  const requestId = randomUUID();

  const authz = await requireRole("admin", {
    requestId,
    resource: "channel_sessions",
    allowPlatformAdmin: true,
  });
  if (!authz.ok) return authz.response;
  const { user, org: activeOrg } = authz;

  try {
    const texto = await request.text();
    const corpo = PareamentoSchema.safeParse(texto ? JSON.parse(texto) : {});
    if (!corpo.success) {
      return fail("invalid_request", "Invalid pairing options.", 400, { requestId });
    }
  } catch {
    return fail("invalid_request", "Invalid request body.", 400, { requestId });
  }

  const wacalls = getWacallsClient();
  if (!wacalls) {
    return fail(
      "wacalls_not_configured",
      "Set the voice service's address and credential: WACALLS_API_BASE_URL and WACALLS_API_TOKEN.",
      503,
      { requestId },
    );
  }

  const supabase = await createClient();

  // ⚠️ O CONSENTIMENTO É EXIGIDO AQUI, e este é o lugar certo: parear é o ato
  // que CRIA a exposição — a partir dele existe um segundo aparelho vinculado …
  const vozDesligada = await exigirVozLigada(supabase, activeOrg.orgId, {
    requestId,
    instalacaoOferece: true,
  });
  if (vozDesligada) return vozDesligada;

  const { data: existingRaw } = await supabase
    .from("channel_sessions")
    .select("id, wacalls_session_id, wacalls_paired_at")
    .eq("organization_id", activeOrg.orgId)
    .eq("provider", "wacalls")
    .is("archived_at", null)
    .maybeSingle();
  const existing = existingRaw as {
    id: string;
    wacalls_session_id: string | null;
    wacalls_paired_at: string | null;
  } | null;

  if (existing?.wacalls_paired_at) {
    // Re-parear por cima de um aparelho vinculado é exatamente o `/pair` que
    // este arquivo existe para não chamar.
    return jaPareada(requestId);
  }

  const nome = nomeDaSessaoDeVoz(activeOrg.orgId);
  // A sessão criada NESTA requisição, enquanto o banco ainda não a conhece.
  let criadaSemRegistro: string | null = null;

  try {
    let channelSessionId = existing?.id ?? null;

    // Falha aqui é 502 e NADA é apagado: sem saber o estado do WaCalls, apagar
    // pode deslogar um aparelho vinculado.
    const noWacalls = await wacalls.listSessions();

    const pareada = noWacalls.find(
      (s) =>
        pareadaNoWacalls(s) &&
        (s.id === existing?.wacalls_session_id || s.name === nome),
    );
    if (pareada) {
      // O banco estava atrasado. Grava o que o WaCalls já sabe e devolve 409 —
      // a tela recarrega o estado e passa a dizer "pareado".
      const agora = new Date().toISOString();
      const vinculo = {
        wacalls_session_id: pareada.id,
        wacalls_paired_at: agora,
        wacalls_jid: pareada.jid || null,
        status: "WORKING",
        last_status_change_at: agora,
      };
      const { error: recErr } = channelSessionId
        ? await supabase
            .from("channel_sessions")
            .update(vinculo)
            .eq("id", channelSessionId)
            .eq("organization_id", activeOrg.orgId)
        : await supabase.from("channel_sessions").insert({
            organization_id: activeOrg.orgId,
            provider: "wacalls",
            webhook_secret_encrypted: Buffer.from([0]),
            ...vinculo,
          });
      if (recErr) throw new Error(`channel_sessions reconcile: ${recErr.message}`);
      logger.warn("wacalls: pareamento pedido para sessão já pareada no serviço de voz", {
        request_id: requestId,
        organization_id: activeOrg.orgId,
      });
      return jaPareada(requestId);
    }

    const descartadas: string[] = [];
    for (const s of noWacalls) {
      const minha = s.id === existing?.wacalls_session_id || s.name === nome;
      if (!minha) continue;
      await descartarSessaoNaoPareada(wacalls, s.id);
      descartadas.push(s.id);
    }

    const created = await wacalls.createSession(nome);
    const wacallsSessionId = created.id;
    criadaSemRegistro = wacallsSessionId;

    if (channelSessionId) {
      const { error: updErr } = await supabase
        .from("channel_sessions")
        .update({ wacalls_session_id: wacallsSessionId, status: "STARTING" })
        .eq("id", channelSessionId)
        .eq("organization_id", activeOrg.orgId);
      if (updErr) throw new Error(`channel_sessions update: ${updErr.message}`);
    } else {
      // webhook_path_token/webhook_secret_encrypted são NOT NULL na tabela
      // mas não fazem sentido pra este provider — o WaCalls empurra estado …
      const { data: inserted, error: insertErr } = await supabase
        .from("channel_sessions")
        .insert({
          organization_id: activeOrg.orgId,
          provider: "wacalls",
          wacalls_session_id: wacallsSessionId,
          status: "STARTING",
          webhook_secret_encrypted: Buffer.from([0]),
        })
        .select("id")
        .single();
      if (insertErr || !inserted)
        throw new Error(`channel_sessions insert: ${insertErr?.message}`);
      channelSessionId = (inserted as { id: string }).id;
    }
    criadaSemRegistro = null;

    void audit({
      action: "voice.session_pair_started",
      actorUserId: user.id,
      organizationId: activeOrg.orgId,
      resourceType: "channel_session",
      resourceId: channelSessionId,
      requestId,
      metadata: { wacalls_session_id: wacallsSessionId, descartadas },
    });

    return ok({ channelSessionId, wacallsSessionId }, { requestId });
  } catch (err) {
    logger.error("wacalls: pareamento falhou", {
      request_id: requestId,
      organization_id: activeOrg.orgId,
      error: err instanceof Error ? err.message : String(err),
    });
    if (criadaSemRegistro) {
      // Sessão recém-criada, sem QR lido ainda (a resposta nem chegou à tela):
      // apagá-la não desloga ninguém.
      await descartarSessaoNaoPareada(wacalls, criadaSemRegistro).catch((erroAoDesfazer: unknown) => {
        logger.error("wacalls: sessão criada sem registro não pôde ser desfeita", {
          request_id: requestId,
          organization_id: activeOrg.orgId,
          error: erroAoDesfazer instanceof Error ? erroAoDesfazer.message : String(erroAoDesfazer),
        });
      });
    }
    return fail("wacalls_error", wacallsFriendlyError(err), 502, { requestId });
  }
}

function jaPareada(requestId: string): Response {
  return fail(
    "voice_already_paired",
    "Voice calling is already paired. Disconnect the number before pairing another.",
    409,
    { requestId },
  );
}
