/** The 7 AM SUMMARY of the appointment notice on the owner's WhatsApp (migration 0753). */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { aplicaResumoDoDia } from "@/lib/agenda/aviso-de-agendamento";
import { criarDepsDoAvisoDeAgendamento } from "@/lib/agenda/aviso-de-agendamento.handler";
import { aplicaLembretesAoDono, createSupabaseLembreteAoDonoDb } from "@/lib/agenda/lembrete-ao-dono";
import { ok, fail } from "@/lib/api/wrappers";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { logger } from "@/lib/logger";
import { idsDeOrgsParadas } from "@/lib/organizacao/operante";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/** How many organizations one run serves. The rest waits for the one 10 min from now. */
const TETO_DE_ORGANIZACOES = 200;

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!autorizaCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("config_aviso_de_agendamento")
    .select("organization_id")
    .eq("ligado", true)
    .limit(TETO_DE_ORGANIZACOES);
  if (error) {
    logger.error("[agenda-resumo-do-dia] configurações não lidas", { error: error.message, requestId });
    return fail("internal_error", "Failed to fetch settings.", 500, { requestId });
  }
  const ligadas = ((data ?? []) as Array<{ organization_id: string }>).map((l) => l.organization_id);
  if (ligadas.length === 0) return ok({ organizacoes: 0, enviados: 0, desfechos: {} }, { requestId });

  // A stopped organization (suspended, redacted, archived) neither spends nor speaks.
  const paradas = new Set(await idsDeOrgsParadas(admin));
  const deps = await criarDepsDoAvisoDeAgendamento();
  // THE REMINDER TO THE OWNER (migration 9326) runs in the SAME run and through the SAME
  // send path: whoever didn't turn on `lembrar_antes` leaves on the first step.
  const dbDoLembrete = createSupabaseLembreteAoDonoDb(admin);

  let enviados = 0;
  let lembretes = 0;
  const desfechos: Record<string, number> = {};
  const contar = (chave: string) => {
    desfechos[chave] = (desfechos[chave] ?? 0) + 1;
  };

  for (const orgId of ligadas) {
    if (paradas.has(orgId)) {
      contar("organizacao_parada");
      continue;
    }
    try {
      const lembrete = await aplicaLembretesAoDono(deps, dbDoLembrete, orgId);
      lembretes += lembrete.enviados;
      for (const [chave, n] of Object.entries(lembrete.desfechos)) {
        desfechos[`lembrete:${chave}`] = (desfechos[`lembrete:${chave}`] ?? 0) + n;
      }
    } catch (err) {
      contar("lembrete:erro");
      logger.error("[agenda-resumo-do-dia] lembrete ao dono falhou", {
        organization_id: orgId,
        error: err instanceof Error ? err.message : String(err),
        requestId,
      });
    }
    try {
      const desfecho = await aplicaResumoDoDia(deps, orgId);
      if (desfecho.status === "ok") enviados += 1;
      // Only the detail prefix: `ja_resolvido:enviado` and `ja_resolvido:falhou`
      // are the same number in the run's count.
      contar(`${desfecho.status}:${(desfecho.detail ?? "").split(":")[0]}`);
    } catch (err) {
      // A faulty organization can't take down the summary of the others.
      contar("erro");
      logger.error("[agenda-resumo-do-dia] resumo falhou", {
        organization_id: orgId,
        error: err instanceof Error ? err.message : String(err),
        requestId,
      });
    }
  }

  return ok({ organizacoes: ligadas.length, enviados, lembretes, desfechos }, { requestId });
}

export const GET = handle;
export const POST = handle;
