/** POST /api/v1/system/agent — endpoint ÚNICO do agente do host. */
import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { env } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { CHANGELOG_MAX_BYTES } from "@/lib/system/changelog";
import { canTransition, type RunStatus } from "@/lib/system/update-run";
import { logger } from "@/lib/logger";
import { runtimeConfirmationSchema, supportsForcedUpdate } from "@/lib/system/runtime-identity";

export const dynamic = "force-dynamic";

const heartbeat = z.object({
  kind: z.literal("heartbeat"),
  // Só o código do agente que consome o booleano anuncia esta capacidade.
  supports_forced_update: z.boolean().optional().default(false),
  current_version: z.string().max(64),
  current_sha: z.string().max(64),
  off_release: z.boolean(),
  latest_version: z.string().max(64),
  // "não consegui comparar" ≠ "não há nada novo". Opcional com default:
  compare_failed: z.boolean().optional().default(false),
  // "não anunciei tag" ≠ "nunca houve tag publicada" — a mesma dúvida do
  // campo acima, mas para distinguir "à frente da última publicada" de …
  has_known_release: z.boolean().optional().default(true),
  changelog: z.string().max(CHANGELOG_MAX_BYTES),
  runtime_confirmation: runtimeConfirmationSchema.nullable().optional(),
});

const runProgress = z.object({
  kind: z.literal("run_progress"),
  run_id: z.string().uuid(),
  step: z.enum(["backup", "codigo", "banco"]),
});

const runResult = z.object({
  kind: z.literal("run_result"),
  run_id: z.string().uuid(),
  status: z.enum(["success", "failed", "failed_rolled_back"]),
  log_tail: z.string().max(16_000),
  // O que a rodada do banco contou de si mesma: se a base estava ocupada, quantas
  // retentativas custou e em qual passada fechou.
  disputa_de_banco: z.boolean().optional(),
  retentativas_do_banco: z.number().int().min(0).optional(),
  passada_do_banco: z.number().int().min(1).optional(),
});

/** A volta que ninguém pediu (#2757). */
const rollback = z.object({
  kind: z.literal("rollback"),
  returned_to: z.string().min(1).max(64),
  failed_version: z.string().min(1).max(64),
  ok: z.boolean().optional(),
  reason: z.string().max(2_000),
});

const body = z.discriminatedUnion("kind", [heartbeat, runProgress, runResult, rollback]);

/** As três colunas da rodada do banco, numa escrita própria e best-effort. */
async function gravarRodadaDoBanco(
  db: ReturnType<typeof createAdminClient>,
  payload: {
    run_id: string;
    disputa_de_banco?: boolean;
    retentativas_do_banco?: number;
    passada_do_banco?: number;
  },
): Promise<void> {
  const mediu =
    payload.disputa_de_banco !== undefined ||
    payload.retentativas_do_banco !== undefined ||
    payload.passada_do_banco !== undefined;
  if (!mediu) return;

  const { error } = await db
    .from("system_update_runs")
    .update({
      disputa_de_banco: payload.disputa_de_banco ?? null,
      retentativas_do_banco: payload.retentativas_do_banco ?? null,
      passada_do_banco: payload.passada_do_banco ?? null,
    })
    .eq("id", payload.run_id);

  if (error) {
    logger.warn("[system/agent] a rodada do banco não foi gravada — o run fecha assim mesmo", {
      error: error.message,
      runId: payload.run_id,
    });
  }
}

function secretMatches(provided: string): boolean {
  const accepted = [env.INTERNAL_CRON_SECRET, env.INTERNAL_SECRET].filter(Boolean);
  return accepted.some((expected) => {
    const a = Buffer.from(provided);
    const b = Buffer.from(expected);
    // timingSafeEqual LANÇA se os tamanhos diferirem — o curto-circuito aqui
    // evita que um segredo de tamanho errado vire 500 em vez de 401.
    return a.length === b.length && timingSafeEqual(a, b);
  });
}

export async function POST(req: NextRequest): Promise<Response> {
  const auth = req.headers.get("authorization") ?? "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice("Bearer ".length).trim() : "";
  const provided = bearer || (req.headers.get("x-cron-secret")?.trim() ?? "");
  if (!provided || !secretMatches(provided)) {
    return fail("unauthorized", "Invalid credential.", 401);
  }

  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", "Invalid body.", 422, { details: parsed.error.flatten() });
  }

  const db = createAdminClient();
  const payload = parsed.data;

  if (payload.kind === "heartbeat") {
    const recebidoEm = new Date().toISOString();
    const observacao = payload.runtime_confirmation
      ? { ...payload.runtime_confirmation, supports_forced_update: payload.supports_forced_update }
      : null;
    const { error } = await db
      .from("system_version")
      .update({
        // An old heartbeat must invalidate earlier evidence, never refresh it.
        runtime_confirmation: observacao,
        current_version: payload.current_version,
        current_sha: payload.current_sha,
        off_release: payload.off_release,
        latest_version: payload.latest_version,
        compare_failed: payload.compare_failed,
        has_known_release: payload.has_known_release,
        changelog_raw: payload.changelog,
        agent_last_seen_at: recebidoEm,
        updated_at: recebidoEm,
      })
      .eq("id", 1);
    if (error) {
      logger.error("[system/agent] heartbeat falhou", { error: error.message });
      return fail("internal_error", "I couldn't save the state.", 500);
    }

    // "Há pedido?" tem UMA fonte de verdade: o run em `dispatched`.
    const { data: run, error: runLookupError } = await db
      .from("system_update_runs")
      .select("id, status, to_version, force_requested")
      .eq("status", "dispatched")
      .order("dispatched_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (runLookupError) {
      logger.error("[system/agent] heartbeat não conseguiu achar o run pendente", {
        error: runLookupError.message,
      });
      return fail("internal_error", "I couldn't check the update request.", 500);
    }

    // Um agente antigo pode assumir um pedido aceito por uma execução nova.
    // Não entregar uma força que ele ignoraria e reportaria como sucesso normal.
    if (run?.force_requested === true && !supportsForcedUpdate(observacao, recebidoEm)) {
      const { data: encerrado, error: encerramentoError } = await db
        .from("system_update_runs")
        .update({
          status: "failed",
          finished_at: recebidoEm,
          log_tail:
            "The server agent hasn't confirmed support for redoing the update from the screen yet.",
        })
        .eq("id", run.id)
        .eq("status", "dispatched")
        .select("id")
        .maybeSingle();
      if (encerramentoError) {
        logger.error("[system/agent] não consegui recusar o pedido de força sem suporte", {
          error: encerramentoError.message,
        });
        return fail("internal_error", "Couldn't close the update request.", 500);
      }
      if (encerrado)
        await audit({
          action: "system.update_finished",
          resourceType: "system_update_run",
          resourceId: run.id,
          metadata: { status: "failed", reason: "forced_update_not_supported" },
          actingAsPlatformAdmin: true,
        });
      return ok({ update_requested: false, run_id: null, to_version: "", force_requested: false });
    }

    return ok({
      update_requested: Boolean(run),
      run_id: run?.id ?? null,
      // Vazio = sem alvo nomeado no run (rota anterior a #2757, ou run sem
      // `to_version`): o agente cai no de sempre, a última release publicada.
      to_version: run?.to_version ?? "",
      force_requested: run?.force_requested === true,
    });
  }

  // Ela não tem `run_id`: ninguém pediu pela tela, então não existe run em
  // `dispatched` para fechar.
  if (payload.kind === "rollback") {
    const agora = new Date().toISOString();
    // O DESFECHO decide o status, e é o único lugar onde isso é decidido
    // (#3271). `failed_rolled_back` é a volta que TERMINOU:
    const voltouBem = payload.ok === true;
    const desfechoDaVolta = voltouBem ? "failed_rolled_back" : "failed";
    const { error } = await db.from("system_update_runs").insert({
      from_version: payload.returned_to,
      to_version: payload.failed_version,
      status: desfechoDaVolta,
      requested_by: null,
      dispatched_at: agora,
      finished_at: agora,
      log_tail: payload.reason,
    });
    if (error) {
      // Fatal para ESTA mensagem, e só para ela: sem a linha, a volta some do
      // painel e o agente não tem como saber (recebe 500 e anota no log dele).
      logger.error("[system/agent] a volta automática não foi registrada", {
        error: error.message,
      });
      return fail("internal_error", "Couldn't record the automatic rollback.", 500);
    }
    await audit({
      action: "system.update_finished",
      resourceType: "system_update_run",
      // Sem id: a linha não foi pedida por ninguém e o insert não a devolve.
      metadata: {
        status: desfechoDaVolta,
        volta_automatica: true,
        de: payload.failed_version,
        para: payload.returned_to,
      },
      actingAsPlatformAdmin: true,
    });
    return ok({ update_requested: false });
  }

  // Erro de leitura ≠ "não existe": sem checar, uma falha de banco viraria 404
  // e o agente trataria o run como inexistente — o mesmo defeito que reprovou …
  const { data: run, error: runReadError } = await db
    .from("system_update_runs")
    .select("id, status")
    .eq("id", payload.run_id)
    .maybeSingle();

  if (runReadError) {
    logger.error("[system/agent] leitura do run falhou", {
      error: runReadError.message,
      runId: payload.run_id,
    });
    return fail("internal_error", "I couldn't read the update.", 500);
  }

  if (!run) return fail("not_found", "Update not found.", 404);

  if (payload.kind === "run_progress") {
    if (run.status !== "dispatched") {
      return fail("state_conflict", "This update has already finished.", 409);
    }
    const { error } = await db
      .from("system_update_runs")
      .update({ last_step: payload.step })
      .eq("id", payload.run_id);
    if (error) {
      logger.error("[system/agent] run_progress falhou", {
        error: error.message,
        runId: payload.run_id,
      });
      return fail("internal_error", "I couldn't save the step.", 500);
    }
    return ok({ update_requested: false, run_id: payload.run_id });
  }

  if (!canTransition(run.status as RunStatus, payload.status)) {
    return fail("invalid_state_transition", "This update has already finished.", 409);
  }

  // As três colunas da RODADA DO BANCO saem numa escrita PRÓPRIA e best-effort,
  // antes da que fecha o run:
  await gravarRodadaDoBanco(db, payload);

  // A escrita que FECHA o run é a última, e é a única fatal. Se ela falhar, nada
  // mais acontece:
  const { error: runUpdateError } = await db
    .from("system_update_runs")
    .update({
      status: payload.status,
      log_tail: payload.log_tail,
      finished_at: new Date().toISOString(),
    })
    .eq("id", payload.run_id);

  if (runUpdateError) {
    logger.error("[system/agent] run_result falhou ao finalizar o run", {
      error: runUpdateError.message,
      runId: payload.run_id,
    });
    return fail("internal_error", "I couldn't finish the update.", 500);
  }

  // Nada a "limpar" além disto: fechar o run É o fim do pedido, porque o run
  // é a única fonte da verdade sobre haver pedido (ver o heartbeat acima).

  await audit({
    action: "system.update_finished",
    resourceType: "system_update_run",
    resourceId: payload.run_id,
    metadata: { status: payload.status },
    actingAsPlatformAdmin: true,
  });

  return ok({ update_requested: false, run_id: payload.run_id });
}
