/** GET/POST /api/v1/cron/recover-stuck-messages — issue #129. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { logger } from "@/lib/logger";
import {
  emitirFalhaDeEntrega,
  telefoneDoEmbed,
  type EmbedDoContato,
} from "@/lib/messaging/falha-de-entrega";
import { MAX_REENVIOS, TETO_DA_ESPERA_DA_FILA_MS } from "@/lib/messaging/reenvio-desacelerado";
import { createAdminClient } from "@/lib/supabase/admin";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { recursoOcioso } from "@/lib/cron/piso-ocioso";

export const dynamic = "force-dynamic";

/** Prazo do `CLAUDE.md` (seção de canal) e da regra W-12. Não é chute: */
export const STUCK_AFTER_MS = 5 * 60 * 1000;

/** Quanto tempo uma mensagem pode esperar antes de virar aviso. */
const ESPERA_ESQUECIDA_MS = 15 * 60 * 1000;

/**
 * O prazo da `queued` que pode ter nova tentativa agendada. O reenvio
 * desacelerado faz até 5 pedidos (o inicial + `MAX_REENVIOS`), e cada um espera …
 */
const ESPERA_COM_TENTATIVA_MS = (MAX_REENVIOS + 1) * TETO_DA_ESPERA_DA_FILA_MS;

/**
 * Passado isto a mensagem sai do radar. A `queued` não tem quem a tire desse
 * estado, então sem teto a primeira rodada depois de atualizar acusaria todo o …
 */
const ESPERA_TETO_MS = 24 * 60 * 60 * 1000;

/**
 * Fixo, sem a contagem: o dedup casa pelo título, e um título com número abriria
 * um segundo aviso quando 1 virasse 2, com o primeiro ainda aberto.
 */
const TITULO_DA_ESPERA = "Messages were left waiting and didn't go out";

interface EsperaRow {
  id: string;
  organization_id: string;
  conversation_id: string;
  created_at: string;
  metadata: { queued_reason?: unknown } | null;
  channel_sessions: { status: string | null } | null;
}

/** Quando a mensagem deixa de ser espera legítima e passa a merecer aviso. */
function vencimentoDaEspera(m: EsperaRow): number {
  const prazo =
    m.metadata?.queued_reason === "channel_session_not_working"
      ? ESPERA_ESQUECIDA_MS
      : ESPERA_COM_TENTATIVA_MS;
  return new Date(m.created_at).getTime() + prazo;
}

/** Teto por invocação — a rodada seguinte pega o resto. */
const SCAN_LIMIT = 500;

interface StuckMessage {
  id: string;
  organization_id: string;
  conversation_id: string;
  contact_id: string | null;
  created_at: string;
  sent_via: string;
  contacts: EmbedDoContato;
}

export interface RecoverResult {
  scanned: number;
  failed: number;
  organizations: number;
  /** Mensagens que esperavam num canal que já voltou — viraram aviso. */
  esperando: number;
}

/** AS QUE FICARAM ESPERANDO NUM CANAL QUE JÁ VOLTOU. */
async function avisarEsperaEsquecida(
  admin: ReturnType<typeof createAdminClient>,
  now: Date,
  requestId: string,
): Promise<number> {
  const corte = new Date(now.getTime() - ESPERA_ESQUECIDA_MS).toISOString();
  const teto = new Date(now.getTime() - ESPERA_TETO_MS).toISOString();

  // Da mais nova para a mais velha: com mais linhas que o limite, é a mais nova
  // que decide se o aviso reabre.
  const { data, error } = await admin
    .from("messages")
    .select(
      "id, organization_id, conversation_id, created_at, metadata, channel_sessions:channel_session_id(status)",
    )
    .eq("direction", "outbound")
    .eq("status", "queued")
    .lt("created_at", corte)
    .gte("created_at", teto)
    .order("created_at", { ascending: false })
    .limit(SCAN_LIMIT);

  if (error) {
    logger.warn("[recover-stuck-messages] varredura de espera falhou", {
      error: error.message,
      requestId,
    });
    return 0;
  }

  // Só as que esperam num canal que JÁ VOLTOU. Enquanto a conexão segue caída,
  // esperar é o comportamento certo e avisar seria repetir o alerta de queda.
  const esquecidas = ((data ?? []) as unknown as EsperaRow[]).filter(
    (m) => m.channel_sessions?.status === "WORKING" && vencimentoDaEspera(m) <= now.getTime(),
  );
  if (esquecidas.length === 0) return 0;

  const porOrg = new Map<string, EsperaRow[]>();
  for (const m of esquecidas) {
    porOrg.set(m.organization_id, [...(porOrg.get(m.organization_id) ?? []), m]);
  }

  let avisadas = 0;
  for (const [orgId, linhas] of porOrg) {
    const n = linhas.length;

    // Um aviso por organização: o mesmo enquanto estiver aberto, e outro só para
    // a mensagem que venceu depois dele (ver "O aviso não volta sozinho").
    const { data: ultimo, error: lerErr } = await admin
      .from("agent_inbox_items")
      .select("status, created_at")
      .eq("organization_id", orgId)
      .eq("kind", "message_send_stuck")
      .eq("title", TITULO_DA_ESPERA)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (lerErr) {
      // Sem saber se já há aviso, abrir arriscaria duplicar um crítico. A rodada
      // seguinte pergunta de novo.
      logger.warn("[recover-stuck-messages] leitura do aviso de espera falhou", {
        error: lerErr.message,
        organization_id: orgId,
        requestId,
      });
      continue;
    }
    const venceuPorUltimo = Math.max(...linhas.map(vencimentoDaEspera));
    const jaCoberta = ultimo && new Date(ultimo.created_at).getTime() >= venceuPorUltimo;
    if (ultimo?.status === "open" || jaCoberta) continue;

    const { error: insErr } = await admin.from("agent_inbox_items").insert({
      organization_id: orgId,
      kind: "message_send_stuck",
      severity: "critical",
      title: TITULO_DA_ESPERA,
      body:
        `${n === 1 ? "One message follows" : `${n} mensagens seguem`} waiting to send, and the connection is already up. Open the conversation to decide what to do. Nothing was resent automatically: the text may no longer make sense after so long.`,
      ref_kind: "conversation",
      ref_id: linhas[0]?.conversation_id ?? null,
    });
    if (insErr) {
      logger.error("[recover-stuck-messages] aviso de espera esquecida falhou", {
        error: insErr.message,
        organization_id: orgId,
        requestId,
      });
      continue;
    }
    avisadas += n;
  }
  return avisadas;
}

/**
 * Separado do handler HTTP para o teste poder exercitar a REGRA sem montar
 * request/auth — e para o handler ficar sendo só borda.
 */
export async function recoverStuckMessages(
  admin: ReturnType<typeof createAdminClient>,
  now: Date,
  requestId: string,
): Promise<RecoverResult> {
  const cutoff = new Date(now.getTime() - STUCK_AFTER_MS).toISOString();

  // O corte é por `created_at`, como a regra W-12 escreve — e não por `sent_at`,
  // que é o campo que o caminho de envio reescreve.
  const { data, error } = await admin
    .from("messages")
    .select(
      "id, organization_id, conversation_id, contact_id, created_at, sent_via, contacts:contact_id(phone_number)",
    )
    .eq("direction", "outbound")
    .eq("status", "sending")
    .lt("created_at", cutoff)
    .limit(SCAN_LIMIT);

  if (error) throw new Error(`query_failed: ${error.message}`);

  const stuck = (data ?? []) as StuckMessage[];
  if (stuck.length === 0) {
    // Sair aqui seria pular a varredura de espera — e ela é o caso COMUM:
    const esperando = await avisarEsperaEsquecida(admin, now, requestId);
    return { scanned: 0, failed: 0, organizations: 0, esperando };
  }

  const porOrg = new Map<string, StuckMessage[]>();
  for (const m of stuck) porOrg.set(m.organization_id, [...(porOrg.get(m.organization_id) ?? []), m]);

  const MOTIVO_DO_TIMEOUT = `Sending not confirmed within ${STUCK_AFTER_MS / 60000} min — marked as failed by recover-stuck-messages.`;
  let marcadas = 0;
  const orgsComAviso: string[] = [];

  for (const [orgId, mensagens] of porOrg) {
    // O `.eq("status","sending")` no UPDATE É o claim atômico: se o envio
    // concluiu entre o SELECT e o UPDATE (corrida real — o ack pode chegar a …
    const { data: updated, error: updErr } = await admin
      .from("messages")
      .update({
        status: "failed",
        error_code: "send_timeout",
        error_message: MOTIVO_DO_TIMEOUT,
        updated_at: now.toISOString(),
      })
      .in(
        "id",
        mensagens.map((m) => m.id),
      )
      .eq("organization_id", orgId)
      .eq("status", "sending")
      .select("id");

    if (updErr) {
      logger.error("[recover-stuck-messages] update falhou", {
        error: updErr.message,
        organization_id: orgId,
        requestId,
      });
      continue;
    }

    const marcadasAgora = (updated ?? []) as { id: string }[];
    const n = marcadasAgora.length;
    if (n === 0) continue; // outra rodada (ou o ack) chegou primeiro
    marcadas += n;
    orgsComAviso.push(orgId);

    // W-12 promete o evento `message.failed`. O trigger não serve: ele é AFTER
    // INSERT, então mudar o status não emite nada.
    const porMensagem = new Map(mensagens.map((m) => [m.id, m]));
    await Promise.all(
      marcadasAgora.map(({ id }) => {
        const m = porMensagem.get(id);
        return emitirFalhaDeEntrega(admin, {
          organizationId: orgId,
          source: "recover-stuck-messages",
          requestId,
          falha: {
            message_id: id,
            conversation_id: m?.conversation_id ?? null,
            contact_id: m?.contact_id ?? null,
            contact: telefoneDoEmbed(m?.contacts),
            sent_via: m?.sent_via ?? null,
            erro: { codigo: "send_timeout", titulo: MOTIVO_DO_TIMEOUT },
          },
        });
      }),
    );

    // Um aviso por org por rodada, não um por mensagem: quando um worker cai, o
    // que trava não é uma mensagem, é o envio inteiro — N avisos idênticos …
    const { error: inboxErr } = await admin.from("agent_inbox_items").insert({
      organization_id: orgId,
      kind: "message_send_stuck",
      severity: "critical",
      title:
        n === 1
          ? "A reply didn't reach the customer"
          : `${n} replies didn't reach the customer`,
      body:
        `They stayed more than ${STUCK_AFTER_MS / 60000} minutes waiting to send and were marked as failed. Check that the WhatsApp connection is active and the sending worker is running. Nothing was resent automatically — resending without knowing the cause risks sending the same message twice.`,
      ref_kind: "conversation",
      ref_id: mensagens[0]?.conversation_id ?? null,
    });
    if (inboxErr) {
      // O aviso é o que torna a falha visível; perdê-lo em silêncio recriaria o
      // defeito que este cron existe para consertar.
      logger.error("[recover-stuck-messages] aviso na Central falhou", {
        error: inboxErr.message,
        organization_id: orgId,
        requestId,
      });
    }
  }

  // A outra metade do mesmo problema: `sending` morre em silêncio, `queued`
  // espera em silêncio. Roda mesmo quando não havia nada em `sending`.
  const esperando = await avisarEsperaEsquecida(admin, now, requestId);

  return {
    scanned: stuck.length,
    failed: marcadas,
    organizations: orgsComAviso.length,
    esperando,
  };
}

/** O QUE RODA DEPOIS DO PORTÃO DO PISO OCIOSO (#3773), na ordem do arquivo. */
const PASSOS_DEPOIS_DO_PORTAO = [
  "let result",
  "try",
  "if (result.failed > 0 || result.esperando > 0)",
  "return",
] as const;
void PASSOS_DEPOIS_DO_PORTAO;

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!autorizaCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  // O PISO OCIOSO (#3731): Sem mensagem `sending` antiga não há envio travado para marcar.
  if (await recursoOcioso("mensagem_presa")) return ok({ pulado: "recurso_ocioso" }, { requestId });

  let result: RecoverResult;
  try {
    result = await recoverStuckMessages(createAdminClient(), new Date(), requestId);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    logger.error("[recover-stuck-messages] falhou", { error: detail, requestId });
    return fail("internal_error", "Failed to recover stuck messages.", 500, { requestId });
  }

  // Varredura que não marcou nada nem abriu aviso não é mutação e não ocupa linha
  // de auditoria (mesmo critério do snooze-watcher e do followup-flow-worker).
  if (result.failed > 0 || result.esperando > 0) {
    void audit({
      action: "message.recover_stuck_run",
      organizationId: null,
      bypassedRls: true,
      metadata: result as unknown as Record<string, unknown>,
      requestId,
    });
  }

  return ok(result, { requestId });
}

export async function GET(req: NextRequest): Promise<Response> {
  return handle(req);
}

export async function POST(req: NextRequest): Promise<Response> {
  return handle(req);
}
