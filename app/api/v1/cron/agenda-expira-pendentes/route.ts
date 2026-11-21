/** O PEDIDO QUE NINGUÉM DECIDIU LIBERA O HORÁRIO. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { patchDeExpiracao } from "@/lib/agenda/patch-de-expiracao";
import { audit } from "@/lib/audit";
import { logger } from "@/lib/logger";
import { agendaSettingsSchema } from "@/lib/schemas/settings";
import { createAdminClient } from "@/lib/supabase/admin";
import { aposVagaLiberada, varrerOfertasVencidas } from "@/lib/agenda/encaixe-supabase";
import { autorizaCron } from "@/lib/auth/cron-auth";

export const dynamic = "force-dynamic";

/** Teto por rodada. A varredura roda a cada 15 min; sobra volta na seguinte. */
const LIMITE_DA_VARREDURA = 500;

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!autorizaCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  const admin = createAdminClient();
  const agora = new Date();

  // A oferta de encaixe tem prazo próprio, mais curto que o do pendente. Com o
  // módulo desligado esta chamada não toca na tabela.
  const encaixes = await varrerOfertasVencidas(admin, { agora });

  // O prazo é POR ORGANIZAÇÃO, então a varredura não pode usar um corte único
  // de `created_at` no SQL.
  const { data, error } = await admin
    .from("calendar_appointments")
    .select("id, organization_id, created_at, starts_at")
    .eq("status", "pending")
    .order("created_at", { ascending: true })
    .limit(LIMITE_DA_VARREDURA);

  if (error) {
    logger.error("[agenda-expira-pendentes] consulta falhou", { error: error.message, requestId });
    return fail("internal_error", "Failed to fetch pending items.", 500, { requestId });
  }

  const linhas = data ?? [];
  if (linhas.length === 0) {
    return ok(
      { examinados: 0, expirados: 0, mantidos: 0, encaixes: encaixes.vencidas, reoferecidos: encaixes.reoferecidas },
      { requestId },
    );
  }

  // Um SELECT por organização presente, não um por linha.
  const orgs = [...new Set(linhas.map((l) => l.organization_id))];
  const { data: configs } = await admin
    .from("organizations")
    .select("id, settings")
    .in("id", orgs);

  const prazoPorOrg = new Map<string, number>();
  for (const o of configs ?? []) {
    const s = (o.settings as { agenda?: unknown } | null)?.agenda;
    prazoPorOrg.set(o.id, agendaSettingsSchema.parse(s ?? {}).pending_expires_after_minutes);
  }

  const expirados: string[] = [];
  let mantidos = 0;
  for (const linha of linhas) {
    const prazo = prazoPorOrg.get(linha.organization_id);
    if (prazo === undefined) {
      // Organização que sumiu entre as duas consultas: não decide nada por ela.
      mantidos += 1;
      continue;
    }
    const nasceu = Date.parse(linha.created_at);
    if (Number.isNaN(nasceu) || nasceu + prazo * 60_000 > agora.getTime()) {
      mantidos += 1;
      continue;
    }
    expirados.push(linha.id);
  }

  if (expirados.length === 0) {
    return ok(
      { examinados: linhas.length, expirados: 0, mantidos, encaixes: encaixes.vencidas, reoferecidos: encaixes.reoferecidas },
      { requestId },
    );
  }

  // `.eq("status","pending")` de novo: se alguém confirmou entre a leitura e
  // aqui, o UPDATE não alcança a linha — e é isso que se quer.
  const { data: efetivados, error: erroUpdate } = await admin
    .from("calendar_appointments")
    .update(patchDeExpiracao(agora))
    .in("id", expirados)
    .eq("status", "pending")
    .select("id");

  if (erroUpdate) {
    logger.error("[agenda-expira-pendentes] update falhou", {
      error: erroUpdate.message,
      tentados: expirados.length,
      requestId,
    });
    return fail("internal_error", "Failed to expire pending items.", 500, { requestId });
  }

  const quantos = efetivados?.length ?? 0;

  // Pendente que expirou é horário que abriu, e a vaga segurada da lista de
  // espera também cai aqui se o prazo da organização for menor que o da oferta.
  for (const { id } of efetivados ?? []) {
    const organizationId = linhas.find((l) => l.id === id)?.organization_id;
    if (organizationId) await aposVagaLiberada({ organizationId, appointmentId: id, agora });
  }

  // Rodada que não expirou nada NÃO é mutação e não audita — a lei está no
  // CLAUDE.md §Audit log, e `cron-audita-so-quando-ha-efeito.test.ts` varre o …
  if (quantos > 0) {
    await audit({
      action: "agenda.pendente_expirado",
      resourceType: "calendar_appointment",
      requestId,
      metadata: { expirados: quantos, examinados: linhas.length },
    });
  }

  return ok(
    {
      examinados: linhas.length,
      expirados: quantos,
      mantidos,
      encaixes: encaixes.vencidas,
      reoferecidos: encaixes.reoferecidas,
    },
    { requestId },
  );
}

export const GET = handle;
export const POST = handle;
