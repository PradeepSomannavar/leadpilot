import { currentExecutionBoundary, guardServiceEffect } from "@/lib/atendimento/fronteira-server";

import type pg from "pg";

import { situacaoDoRetorno, type RetornoAgendado, type RetornoDb } from "./retorno";

const COLUMNS =
  "id, contact_id, next_run_at, enabled, payload, cancelled_at, cancel_reason, last_error";

interface CronRow {
  id: string;
  contact_id?: string | null;
  next_run_at?: Date | string | null;
  enabled?: boolean | null;
  payload?: Record<string, unknown> | null;
  cancelled_at?: Date | string | null;
  cancel_reason?: string | null;
  last_error?: string | null;

  promised_at?: string | null;
}

function iso(v: Date | string | null | undefined): string | null {
  if (v === null || v === undefined) return null;
  return v instanceof Date ? v.toISOString() : v;
}

function text(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v : null;
}

function forReturn(row: CronRow, contactIdDefault: string): RetornoAgendado {
  const payload = row.payload ?? {};
  return {
    id: row.id,
    contactId: row.contact_id ?? contactIdDefault,
    quando: iso(row.next_run_at) ?? "",
    prometidoPara: text(payload.promised_at) ?? text(row.promised_at),
    situacao: situacaoDoRetorno({
      enabled: row.enabled ?? true,
      cancelled_at: iso(row.cancelled_at),
      last_error: row.last_error ?? null,
    }),
    motivo: text(payload.reason) ?? "Follow-up scheduled",
    promessa: text(payload.promise),
    canceladoEm: iso(row.cancelled_at),
    motivoDoCancelamento: row.cancel_reason ?? null,
  };
}

export function criaRetornoDbPg(db: pg.Pool): RetornoDb {
  return {
    async buscaRetornoVivo(orgId, contactId) {
      const { rows } = await db.query<CronRow>(
        `select ${COLUMNS}, (payload->>'promised_at') as promised_at
           from cron_jobs
          where organization_id = $1 and contact_id = $2
            and kind = 'at' and job_kind = 'followup_turn' and enabled = true
          order by next_run_at asc
          limit 1`,
        [orgId, contactId],
      );
      const row = rows[0];
      return row ? forReturn(row, contactId) : null;
    },

    async insere(orgId, input) {
      await guardServiceEffect();
      const boundary = currentExecutionBoundary();
      const { rows } = await db.query<CronRow>(
        `insert into cron_jobs
           (organization_id, contact_id, kind, job_kind, payload, next_run_at)
         values ($1, $2, 'at', 'followup_turn', $3, $4)
         returning ${COLUMNS}`,
        [orgId, input.contactId, { ...input.payload, service_boundary: boundary, conversation_id: boundary?.conversation_id }, input.quando],
      );
      const row = rows[0];
      if (row === undefined) throw new Error("retorno_insert_failed: no row");
      return forReturn(row, input.contactId);
    },

    async buscaPorId(orgId, returnId) {
      const { rows } = await db.query<CronRow>(
        `select ${COLUMNS} from cron_jobs
          where organization_id = $1 and id = $2
            and kind = 'at' and job_kind = 'followup_turn'`,
        [orgId, returnId],
      );
      const row = rows[0];
      return row ? forReturn(row, row.contact_id ?? "") : null;
    },

    async marcaCancelado(orgId, returnIdLocal, when, reasonLocal) {
      const { rowCount } = await db.query(
        `update cron_jobs
            set enabled = false, cancelled_at = $3, cancel_reason = $4, updated_at = now()
          where organization_id = $1 and id = $2
            and kind = 'at' and job_kind = 'followup_turn' and enabled = true`,
        [orgId, returnIdLocal, when, reasonLocal.slice(0, 200)],
      );
      return (rowCount ?? 0) > 0;
    },

    async lista(orgId, contactId, limit) {
      const { rows } = await db.query<CronRow>(
        `select ${COLUMNS} from cron_jobs
          where organization_id = $1 and contact_id = $2
            and kind = 'at' and job_kind = 'followup_turn'
          order by next_run_at desc
          limit $3`,
        [orgId, contactId, limit],
      );
      return rows.map((r) => forReturn(r, contactId));
    },
  };
}
