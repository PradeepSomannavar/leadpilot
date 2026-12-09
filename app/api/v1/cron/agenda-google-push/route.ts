import { NextResponse, type NextRequest } from "next/server";
import { googlePushCandidates } from "@/lib/calendar/google/candidates";
import { onlyFromActiveMembers } from "@/lib/calendar/google/membros";
import { reconcileAppointment } from "@/lib/calendar/google/sync-executor";
import { withRequestId, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { authorizeCron } from "@/lib/auth/cron-auth";
import { idleResource } from "@/lib/cron/piso-ocioso";
export const dynamic = "force-dynamic";

/** WHAT RUNS AFTER THE IDLE-FLOOR GATE (#3773), in file order. */
const PASSOS_DEPOIS_DO_PORTAO = [
  "const db",
  "const {data, error}",
  "if (error)",
  "const effects",
  "const active",
  "for (item of active)",
  "for ([organizationId, summary] of effects)",
  "return",
] as const;
void PASSOS_DEPOIS_DO_PORTAO;

async function executar(req: NextRequest) {
  if (!authorizeCron(req))
    return withRequestId(NextResponse.json(
      { error: { code: "unauthenticated", message: "invalid cron secret" } },
      { status: 401 },
    ), req);
  // THE IDLE FLOOR (#3731): with no appointment that `googlePushCandidates` would pick up
  // (the same `or`, with no connection status filter — the route doesn't have one either), the …
  if (await idleResource("agenda_google_push")) return ok({ pulado: "recurso_ocioso" });
  const db = createAdminClient();
  const { data, error } = await googlePushCandidates(db);
  if (error)
    return withRequestId(NextResponse.json(
      { error: { code: "internal_error", message: "Couldn't read the pending Google item." } },
      { status: 500 },
    ), req);
  const effects = new Map<string, { processados: number; falhas: number }>();
  const active = await onlyFromActiveMembers(db, data ?? []);
  for (const item of active) {
    let result: string;
    try {
      result = await reconcileAppointment(db, item.organization_id, item.id);
    } catch {
      result = "failed";
    }
    if (result === "busy" || result === "unchanged" || result === "terminal") continue;
    const summary = effects.get(item.organization_id) ?? { processados: 0, falhas: 0 };
    if (result === "processed") summary.processados++;
    else summary.falhas++;
    effects.set(item.organization_id, summary);
  }
  for (const [organizationId, summary] of effects) {
    if (summary.processados > 0 || summary.falhas > 0)
      await audit({
        action: "agenda.google.sync_executado",
        organizationId,
        metadata: { direcao: "ida", ...summary },
      });
  }
  return withRequestId(NextResponse.json({ data: { candidatos: data?.length ?? 0, organizacoes: effects.size } }), req);
}
export const GET = executar;
export const POST = executar;
