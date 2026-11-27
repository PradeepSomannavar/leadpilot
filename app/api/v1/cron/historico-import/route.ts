/** historico-import — walks the WhatsApp history imports (#999). */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { fecharAvisosDeClienteRespondido } from "@/lib/channels/historico/avisos-da-queda";
import { MARGEM_PARA_CHAMADA_MS, PRAZO_DA_CHAMADA_MS } from "@/lib/channels/historico/prazo";
import {
  abrirRecuperacoesDasQuedas,
  organizacoesOperantes,
  prepararRecuperacoesAguardando,
} from "@/lib/channels/historico/quedas";
import { rodarUmaRodada, TETO_PADRAO } from "@/lib/channels/historico/rodada";
import { recursoOcioso } from "@/lib/cron/piso-ocioso";
import { logger } from "@/lib/logger";
import { STATUS_OPERANTE, ehOperante, statusDaOrgEmbutida } from "@/lib/organizacao/operante";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/** Imports per call; the oldest ones (by `updated_at`) first. */
const BATCH = 10;
/** Lock lifetime: well above a slow run, so it never runs twice. */
const LOCK_MS = 5 * 60_000;

/** WHAT RUNS AFTER THE IDLE-FLOOR GATE (#3773), in file order. */
const PASSOS_DEPOIS_DO_PORTAO = [
  "const now",
  "const recoveries",
  "const step",
  "expr await step(...)",
  "expr await step(...)",
  "let operating",
  "expr await step(...)",
  "for (organizationId of operating)",
  "const deadline",
  "const {data, error}",
  "if (error)",
  "const rows",
  "let rodadas",
  "let puladas",
  "let failures",
  "const status",
  "for (l of rows)",
  "return",
] as const;
void PASSOS_DEPOIS_DO_PORTAO;

interface Row {
  id: string;
  organization_id: string;
  channel_session_id: string;
  cursor: Record<string, unknown> | null;
  updated_at: string;
  organizations?: { status?: string | null } | Array<{ status?: string | null }> | null;
}

function isLocked(cursor: Record<string, unknown> | null, now: number): boolean {
  const until = cursor?.trava_ate;
  return typeof until === "string" && Date.parse(until) > now;
}

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!autorizaCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  const admin = createAdminClient();
  // THE IDLE FLOOR (#3731): the every-minute run read `importacoes_de_historico`
  // only to get an empty list for whoever never imported the history.
  if (await recursoOcioso("historico")) return ok({ pulado: "recurso_ocioso" }, { requestId });
  // The gate signal also covers what the steps below do (number drops
  // and open notices): leaving here without looking at them would silence recovery.
  const now = new Date();

  // Before the runs (Spec 32): opens the import for each number drop, checks
  // each waiting number live and closes the notices for a customer that already …
  const recoveries = { criadas: 0, promovidas: 0, canceladas: 0, avisosFechados: 0 };
  const step = async (name: string, run: () => Promise<void>) => {
    try {
      await run();
    } catch (err) {
      logger.warn(`[historico-import] ${name} falhou`, {
        detail: err instanceof Error ? err.message : "erro",
        requestId,
      });
    }
  };
  await step("open recoveries from the drops", async () => {
    recoveries.criadas = (await abrirRecuperacoesDasQuedas(admin, now)).criadas;
  });
  await step("prepare pending recoveries", async () => {
    const r = await prepararRecuperacoesAguardando(admin, now);
    recoveries.promovidas = r.promovidas;
    recoveries.canceladas = r.canceladas;
  });
  let operating: string[] = [];
  await step("list operating organizations", async () => {
    operating = await organizacoesOperantes(admin);
  });
  for (const organizationId of operating) {
    await step("fechar avisos de cliente respondido", async () => {
      recoveries.avisosFechados += await fecharAvisosDeClienteRespondido(admin, organizationId);
    });
  }

  const deadline = Date.now() + PRAZO_DA_CHAMADA_MS;
  const { data, error } = await admin
    .from("importacoes_de_historico")
    .select("id, organization_id, channel_session_id, cursor, updated_at, organizations:organization_id!inner(status)")
    .eq("status", "rodando")
    .eq("organizations.status", STATUS_OPERANTE)
    .order("updated_at", { ascending: true })
    .limit(BATCH);
  if (error) {
    logger.error("[historico-import] leitura falhou", { detail: error.message, requestId });
    return fail("internal_error", error.message, 500, { requestId });
  }

  const rows = ((data ?? []) as Row[]).filter((l) => ehOperante(statusDaOrgEmbutida(l.organizations)));
  let rodadas = 0;
  let puladas = 0;
  let failures = 0;
  const status: Record<string, number> = {};

  for (const l of rows) {
    // With no time left for a channel call, the run wouldn't advance: it doesn't even lock.
    if (deadline - Date.now() < MARGEM_PARA_CHAMADA_MS) break;
    if (isLocked(l.cursor, Date.now())) {
      puladas++;
      continue;
    }
    const now = new Date();
    const { data: locked, error: lockError } = await admin
      .from("importacoes_de_historico")
      .update({
        cursor: { ...(l.cursor ?? {}), trava_ate: new Date(now.getTime() + LOCK_MS).toISOString() },
        updated_at: now.toISOString(),
      } as never)
      .eq("id", l.id)
      .eq("organization_id", l.organization_id)
      .eq("status", "rodando")
      .eq("updated_at", l.updated_at)
      .select("id");
    if (lockError || (locked ?? []).length === 0) {
      puladas++;
      continue;
    }

    rodadas++;
    try {
      const r = await rodarUmaRodada(admin, l.id, TETO_PADRAO, { prazo: deadline });
      status[r.status] = (status[r.status] ?? 0) + 1;
      if (r.status === "concluida" || r.status === "erro") {
        void audit({
          action: r.status === "concluida" ? "channel.historico_import_completed" : "channel.historico_import_failed",
          organizationId: l.organization_id,
          resourceType: "channel_session",
          resourceId: l.channel_session_id,
          bypassedRls: true,
          metadata: { importacao_id: l.id, gravadas_na_rodada: r.gravadas },
          requestId,
        });
      }
    } catch (err) {
      // The run stores its own error on the row; what arrives here is what it
      // couldn't even read/write. The lock expires on its own in TRAVA_MS.
      failures++;
      logger.warn("[historico-import] rodada falhou", {
        importacaoId: l.id,
        detail: err instanceof Error ? err.message : "erro",
        requestId,
      });
    }
  }

  return ok({ encontradas: rows.length, rodadas, puladas, falhas: failures, status, recuperacoes: recoveries }, { requestId });
}

export const GET = handle;
export const POST = handle;
