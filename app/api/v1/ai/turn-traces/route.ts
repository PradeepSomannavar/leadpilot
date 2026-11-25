/** GET /api/v1/ai/turn-traces — partial technical reader of the turn trace (#3201). */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { env } from "@/lib/env";
import { traduzir } from "@/lib/i18n/dicionario";
import {
  RETENCAO_TELEMETRIA_DE_IA_DIAS_PADRAO,
  RETENCAO_TELEMETRIA_DE_IA_DIAS_PISO,
  interpretarRetencao,
} from "@/lib/retencao/politica";
import { createClient } from "@/lib/supabase/server";
import { diaIso, janelaDaLeitura } from "@/lib/retencao/janela-do-traco";
import {
  COLUNAS_DO_TRACO,
  LIMITE_MAXIMO,
  reciboDoTraco,
} from "@/lib/agent-engine/agent/recibo-do-traco";

export const dynamic = "force-dynamic";

const DEFAULT_LIMIT = 50;

const queryFilters = z.object({
  conversation_id: z.string().uuid().optional(),
  contact_id: z.string().uuid().optional(),
  /** The real turn is keyed by `job_id` — it's the link with the queue and with `llm_calls`. */
  job_id: z.string().uuid().optional(),
  status: z.enum(["completed", "failed", "aborted"]).optional(),
  /** `real` = a real turn; `previa` = a test run (`is_dry_run`). */
  tipo: z.enum(["real", "previa"]).optional(),
  desde: z.iso.date().optional(),
  ate: z.iso.date().optional(),
  limite: z.coerce.number().int().min(1).max(LIMITE_MAXIMO).default(DEFAULT_LIMIT),
});

/** Why the response came with no trace at all. Never `null` silently. */
type EmptyReason = "nenhum_turno_na_janela" | "fora_da_retencao";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  const authz = await requireRole("manager", { requestId, resource: "ai_turn_traces" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);

  const filters = queryFilters.safeParse(Object.fromEntries(req.nextUrl.searchParams.entries()));
  if (!filters.success) {
    return fail("invalid_query", t("invalid filters"), 422, {
      requestId,
      details: filters.error.issues,
    });
  }
  const { conversation_id, contact_id, job_id, status, tipo: kind, desde: from, ate: to, limite: limit } = filters.data;
  const now = new Date();
  if (from !== undefined && from > (to ?? diaIso(now))) {
    return fail("invalid_query", t("invalid filters"), 422, { requestId });
  }

  // One knob, two readers: the purge (cron) and this route. Reading the SAME
  // `interpretarRetencao` is what keeps the two from diverging — the day one …
  const retention = interpretarRetencao(env.AI_TELEMETRY_RETENTION_DAYS, {
    chave: "AI_TELEMETRY_RETENTION_DAYS",
    padrao: RETENCAO_TELEMETRIA_DE_IA_DIAS_PADRAO,
    piso: RETENCAO_TELEMETRIA_DE_IA_DIAS_PISO,
  });
  const window = janelaDaLeitura({ desde: from, ate: to }, retention.dias, now);
  const windowData = {
    janela: {
      de: diaIso(window.de),
      ate: diaIso(window.foraDaRetencao ? window.de : window.ate),
      dias: window.dias,
    },
    retencao_dias: retention.dias,
    corte_retencao_em: window.corte.toISOString(),
    truncado_pela_retencao: window.truncada,
  };
  if (window.foraDaRetencao) {
    return ok(
      { tracos: [], total: 0, ...windowData, motivo_do_vazio: "fora_da_retencao" },
      { requestId },
    );
  }

  const queryFailure = () =>
    fail("query_failed", t("Internal error. Try again in a moment."), 500, { requestId });
  try {
    const db = await createClient();
    let query = db
      .from("agent_turn_traces")
      .select(COLUNAS_DO_TRACO)
      // The organization comes from the SESSION (the gate already resolved it against the memberships),
      // never from a request filter. RLS from 0721 isolates the same; this is the second one.
      .eq("organization_id", authz.org.orgId)
      .gte("created_at", window.de.toISOString())
      .lt("created_at", window.fimExclusivo.toISOString())
      .order("created_at", { ascending: false })
      .limit(limit);

    if (conversation_id !== undefined) query = query.eq("conversation_id", conversation_id);
    if (contact_id !== undefined) query = query.eq("contact_id", contact_id);
    if (job_id !== undefined) query = query.eq("job_id", job_id);
    if (status !== undefined) query = query.eq("status", status);
    if (kind !== undefined) query = query.eq("is_dry_run", kind === "previa");

    const { data, error } = await query;
    if (error) return queryFailure();
    const tracos = (data ?? []).map(reciboDoTraco);

    // The opposite of silence: an empty list always comes with the why. The screen (next
    // slice) writes the sentence; the route doesn't invent translatable prose.
    const emptyReason: EmptyReason | null = tracos.length > 0 ? null : "nenhum_turno_na_janela";

    return ok(
      {
        tracos,
        total: tracos.length,
        ...windowData,
        motivo_do_vazio: emptyReason,
      },
      { requestId },
    );
  } catch {
    return queryFailure();
  }
}
