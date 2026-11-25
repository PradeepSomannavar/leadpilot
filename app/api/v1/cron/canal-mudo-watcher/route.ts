/** canal-mudo-watcher — a channel that is born mute doesn't stay mute in silence. */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import {
  avaliarCanal,
  DIAS_ATE_AVISAR,
  KIND_CANAL_MUDO,
  type CanalParaAvaliar,
  type MotivoDaResolucao,
} from "@/lib/channels/canal-mudo";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { autorizaCron } from "@/lib/auth/cron-auth";

export const dynamic = "force-dynamic";

/** Cap per run. Database read, no network — fits comfortably in a real installation. */
const LIMITE = 500;

/** What the notice body tells whoever opens Central. No jargon and with the way out. */
const CORPO_DO_AVISO =
  "This channel is in test mode and has no authorized number, so the AI doesn't reply to anyone on it — messages arrive in the Inbox and get no automatic reply. In Connections, authorize the test numbers or open the channel to the public.";

const MOTIVO_LEGIVEL: Record<MotivoDaResolucao, string> = {
  ganhou_numero: "the channel got an authorized number",
  saiu_do_modo_de_teste: "the channel left test mode",
  canal_arquivado: "the channel was archived",
};

interface AvisoAberto {
  id: string;
  ref_id: string | null;
}

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!autorizaCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  const admin = createAdminClient();
  const agora = new Date();

  // The open notices come BEFORE the connections: they are the list of what may
  // need closing, including a channel that vanished from the sweep (archived).
  const { data: abertosBruto, error: erroAvisos } = await admin
    .from("agent_inbox_items")
    .select("id, ref_id")
    .eq("kind", KIND_CANAL_MUDO)
    .eq("status", "open")
    .limit(LIMITE);

  if (erroAvisos) {
    logger.error("[canal-mudo-watcher] leitura dos avisos falhou", {
      detail: erroAvisos.message,
      requestId,
    });
    return fail("internal_error", erroAvisos.message, 500, { requestId });
  }

  const abertos = new Map<string, AvisoAberto>();
  for (const a of (abertosBruto ?? []) as AvisoAberto[]) {
    if (a.ref_id !== null) abertos.set(a.ref_id, a);
  }

  const { data: canaisBruto, error: erroCanais } = await admin
    .from("channel_sessions")
    .select("id, organization_id, status, archived_at, last_status_change_at, metadata")
    .is("archived_at", null)
    .limit(LIMITE);

  if (erroCanais) {
    logger.error("[canal-mudo-watcher] leitura das conexões falhou", {
      detail: erroCanais.message,
      requestId,
    });
    return fail("internal_error", erroCanais.message, 500, { requestId });
  }

  const canais = (canaisBruto ?? []) as CanalParaAvaliar[];
  let avisados = 0;
  let resolvidos = 0;

  const resolver = async (aviso: AvisoAberto, motivo: MotivoDaResolucao): Promise<void> => {
    const { data } = await admin
      .from("agent_inbox_items")
      .update({
        status: "resolved",
        body: `${CORPO_DO_AVISO}

Resolved by the system: ${MOTIVO_LEGIVEL[motivo]}.`,
      })
      .eq("id", aviso.id)
      // O `status` no filtro é a trava: duas rodadas simultâneas (cron + curl à
      // mão) não fecham o mesmo aviso duas vezes nem inflam a contagem.
      .eq("status", "open")
      .select("id")
      .maybeSingle();
    if (data) resolvidos++;
  };

  for (const canal of canais) {
    const desfecho = avaliarCanal(canal, agora);
    const aberto = abertos.get(canal.id);
    abertos.delete(canal.id);

    if (desfecho.acao === "resolver") {
      if (aberto) await resolver(aberto, desfecho.motivo);
      continue;
    }
    if (desfecho.acao === "aguardar" || aberto) continue;

    const { data } = await admin
      .from("agent_inbox_items")
      .insert({
        organization_id: canal.organization_id,
        kind: KIND_CANAL_MUDO,
        // `warn`, not `critical`: nothing is broken, and the channel was set up
        // that way on purpose.
        severity: "warn",
        title: "This channel is in test mode — the AI doesn't reply to anyone",
        body: `${CORPO_DO_AVISO}

It's been like this for ${desfecho.diasMudo} day(s).`,
        ref_kind: "channel_session",
        ref_id: canal.id,
      })
      .select("id")
      .maybeSingle();
    if (data) avisados++;
  }

  // What is left in the map is a notice whose channel didn't show up in the sweep: it was
  // archived (the filter above) or deleted. Either way it stopped being a problem.
  for (const aviso of abertos.values()) await resolver(aviso, "canal_arquivado");

  // A run that opened or closed nothing is NOT a mutation and doesn't take a line in
  // auditoria:
  if (avisados > 0 || resolvidos > 0) {
    void audit({
      action: "channel.canal_mudo_watcher_run",
      organizationId: null,
      bypassedRls: true,
      metadata: { canais: canais.length, avisados, resolvidos, diasAteAvisar: DIAS_ATE_AVISAR },
      requestId,
    });
  }

  return ok({ canais: canais.length, avisados, resolvidos }, { requestId });
}

export async function GET(req: NextRequest): Promise<Response> {
  return handle(req);
}

export async function POST(req: NextRequest): Promise<Response> {
  return handle(req);
}
