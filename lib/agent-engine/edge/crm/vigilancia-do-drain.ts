
import type pg from "pg";

import type { Logger } from "@/lib/agent-engine/obs/logger";


export const TITULO_DRAIN_PARADO = "The AI's automatic replies have stopped";

const STOPPED_DRAIN_BODY =
  "The processing that turns incoming messages into AI replies has stopped moving. Messages keep arriving and being recorded, but the AI doesn't reply until processing resumes. Whoever administers the installation should review the worker service (log and /healthz) and restart it if it doesn't come back on its own.";

export type EstadoDoDrain = "parado" | "saudavel";


export async function sincronizarAvisoDoDrain(
  pool: pg.Pool,
  state: EstadoDoDrain,
  log: Logger,
): Promise<void> {
  try {
    if (state === "saudavel") {
      await pool.query(
        `update agent_inbox_items
            set status = 'resolved', resolved_at = now()
          where kind = 'other' and title = $1 and status = 'open'`,
        [TITULO_DRAIN_PARADO],
      );
      return;
    }


    await pool.query(
      `insert into agent_inbox_items (organization_id, kind, severity, title, body)
       select o.id, 'other', 'warn', $1, $2
         from organizations o
        where not exists (
          select 1 from agent_inbox_items i
           where i.organization_id = o.id and i.kind = 'other' and i.title = $1 and i.status = 'open'
        )`,
      [TITULO_DRAIN_PARADO, STOPPED_DRAIN_BODY],
    );
  } catch (err) {
    log.warn("drain: falhei ao sincronizar o aviso de laço parado na Central", {
      error: (err instanceof Error ? err.message : String(err)).slice(0, 300),
    });
  }
}
