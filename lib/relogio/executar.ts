import { recoverStuckMessages } from "@/app/api/v1/cron/recover-stuck-messages/route";
import { idsDoContatoEGemeos } from "@/lib/channels/contato-por-telefone";
import { drainEventLog } from "@/lib/event-log/drain";
import { ensureHandlersRegistered } from "@/lib/event-log/register-handlers";
import { createSupabaseFollowupGateDb } from "@/lib/followup/agent-followup-gate";
import { inboundEhDestaPergunta } from "@/lib/followup/aplicar-inbound";
import {
  aplicarRespostaInbound,
  createSupabaseAdminClient,
  runFollowupTick,
  type FollowupJobRequest,
  type TickDeps,
} from "@/lib/followup/engine";
import { encerrarRoteirosVencidos } from "@/lib/followup/atendimento";
import { enviarTextoFixoPendente } from "@/lib/followup/enviar-texto-fixo";
import type { EnrollmentRow } from "@/lib/followup/node-handlers";
import { createSupabaseSilenceSweepDb, runSilenceSweep } from "@/lib/followup/silence-sweep";
import { logger } from "@/lib/logger";
import { STATUS_OPERANTE, ehOperante, statusDaOrgEmbutida } from "@/lib/organizacao/operante";
import { runRoutingWorker } from "@/lib/routing/worker";
import { createAdminClient } from "@/lib/supabase/admin";
import type { SupabaseClient } from "@supabase/supabase-js";

export type ResultadoDeTarefa = {
  id: string;
  ok: boolean;
  detalhe?: string;
};

async function enqueueFollowup(job: FollowupJobRequest): Promise<void> {
  const admin = createAdminClient();
  const { error } = await admin.from("job_queue").insert({
    organization_id: job.organization_id,
    contact_id: job.contact_id,
    kind: "followup_turn",
    payload: job.payload,
  });
  if (error) throw new Error(error.message);
}

export async function aplicarRespostasQueChegaram(admin: SupabaseClient, deps: TickDeps): Promise<number> {
  const { data, error } = await admin
    .from("followup_enrollments")
    .select("*, organizations:organization_id!inner(status)")
    .in("status", ["waiting_reply"])
    .eq("organizations.status", STATUS_OPERANTE)
    .limit(40);
  if (error) throw new Error(error.message);
  let n = 0;
  const rows = (data ?? []).filter((row) =>
    ehOperante(
      statusDaOrgEmbutida(
        (row as { organizations?: { status?: string | null } | Array<{ status?: string | null }> | null })
          .organizations,
      ),
    ),
  );
  for (const row of rows) {
    const enrollment = row as EnrollmentRow;
    const { data: contact, error: contactErr } = await admin
      .from("contacts")
      .select("is_personal")
      .eq("organization_id", enrollment.organization_id)
      .eq("id", enrollment.contact_id)
      .maybeSingle();
    if (contactErr) throw new Error(contactErr.message);
    if ((contact as { is_personal?: boolean } | null)?.is_personal === true) continue;
    const ids = await idsDoContatoEGemeos(admin, enrollment.organization_id, enrollment.contact_id);
    const { data: msg, error: msgErr } = await admin
      .from("messages")
      .select("body, sent_at")
      .eq("organization_id", enrollment.organization_id)
      .in("contact_id", ids)
      .eq("direction", "inbound")
      .order("sent_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (msgErr) throw new Error(msgErr.message);
    const text = typeof msg?.body === "string" ? msg.body.trim() : "";
    if (!text) continue;
    const sent = typeof msg?.sent_at === "string" ? msg.sent_at : "";
    if (sent && !inboundEhDestaPergunta(sent, enrollment.updated_at)) continue;
    await aplicarRespostaInbound(deps, enrollment, text);
    n++;
  }
  return n;
}

export async function executarTickDoRelogio(): Promise<{
  tarefas: ResultadoDeTarefa[];
  mexeu: boolean;
}> {
  const admin = createAdminClient();
  const tasks: ResultadoDeTarefa[] = [];
  let changed = false;

  const one = async (id: string, fn: () => Promise<unknown>): Promise<void> => {
    try {
      const r = await fn();
      tasks.push({ id, ok: true, detalhe: r === undefined ? undefined : JSON.stringify(r).slice(0, 400) });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      logger.warn("[relogio] tarefa falhou", { id, error: detail });
      tasks.push({ id, ok: false, detalhe: detail });
    }
  };

  await one("event-log-drain", async () => {
    ensureHandlersRegistered();
    const summary = await drainEventLog(admin);
    if (summary.done > 0 || summary.failed > 0 || summary.dead > 0) changed = true;
    return summary;
  });

  await one("followup-flow-worker", async () => {
    const deps: TickDeps = {
      db: createSupabaseAdminClient(admin),
      clock: () => new Date(),
      enqueueJob: enqueueFollowup,
    };
    const wokenItems = await aplicarRespostasQueChegaram(admin, deps);
    if (wokenItems > 0) {
      changed = true;
    logger.info("[relogio] follow-up avancou por resposta inbound", { acordados: wokenItems });
    }
    const summary = await runFollowupTick(deps);
    if (
      summary.claim_falhou ||
      summary.claimed ||
      summary.advanced ||
      summary.scheduled ||
      summary.failed ||
      summary.dead
    ) {
      changed = true;
    }
    try {
      const sweep = await runSilenceSweep({
        db: createSupabaseSilenceSweepDb(admin),
        gateDb: createSupabaseFollowupGateDb(admin),
        clock: () => new Date(),
      });
      if (sweep.enrolled || sweep.pointers_gated_out || sweep.skipped_existing) changed = true;
    } catch (err) {
      logger.warn("[relogio] silence sweep falhou", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
    try {
      const expiredItems = await encerrarRoteirosVencidos(admin);
      if (expiredItems > 0) {
        changed = true;
        logger.info("[relogio] roteiros de atendimento encerrados por prazo", { expirados: expiredItems });
      }
    } catch (err) {
      logger.warn("[relogio] prazo dos roteiros falhou", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
    const sentItems = await enviarTextoFixoPendente(admin);
    if (sentItems > 0) changed = true;
    return summary;
  });

  await one("routing-worker", async () => {
    const summary = await runRoutingWorker();
    return summary;
  });

  await one("recover-stuck-messages", async () => {
    const summary = await recoverStuckMessages(admin, new Date(), "relogio");
    if (summary.failed > 0) changed = true;
    return summary;
  });

  return { tarefas: tasks, mexeu: changed };
}
