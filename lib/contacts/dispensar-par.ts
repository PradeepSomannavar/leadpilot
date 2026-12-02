import type pg from "pg";
import type { SupabaseClient } from "@supabase/supabase-js";

import { ligadosPorMotivoForte, parDeContatos } from "./duplicados";

export type ResultadoDaDispensa =
  | { ok: true; criada: boolean; candidatos: [string, string] }
  | { ok: false; motivo: "nao_encontrado" | "par_forte" };

const REASON_OF_DISMISSAL = "nao_sao_a_mesma";

const LIMIT_OF_DISMISSALS = 5000;
const SIZE_OF_PAGE_OF_DISMISSALS = 1000;
const BATCH_OF_CONTACTS = 100;
const SKIPS_OF_MERGE = 5;

interface RowOfContact {
  id: string;
  phone_number: string | null;
  email: string | null;
  email_normalized: string | null;
  cpf_hash: string | null;
  wa_identity: string | null;
  wa_lid: string | null;
  source_metadata: Record<string, unknown> | null;
}

export async function dispensarParDeContatos(
  pool: pg.Pool,
  args: { organizationId: string; contactIds: [string, string]; userId: string },
): Promise<ResultadoDaDispensa> {
  const org = args.organizationId;
  const [a, b] = args.contactIds.map((id) => id.toLowerCase()).sort() as [string, string];
  const candidatesLocal: [string, string] = [a, b];

  const db = await pool.connect();
  let errorInTransaction: Error | undefined;
  try {
    await db.query("begin");
    await db.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [
      `merge_queue:${REASON_OF_DISMISSAL}:${org}:${a}:${b}`,
    ]);

    const { rows } = await db.query<RowOfContact>(
      `select id, phone_number, email, email_normalized, cpf_hash, wa_identity, wa_lid, source_metadata
         from public.contacts
        where organization_id = $1
          and id = any($2::uuid[])
          and is_merged_into is null
          and not is_anonymized`,
      [org, [a, b]],
    );
    const byId = new Map(rows.map((row) => [row.id, row] as const));
    const ra = byId.get(a);
    const rb = byId.get(b);
    if (!ra || !rb) {
      await db.query("rollback");
      return { ok: false, motivo: "nao_encontrado" };
    }

    if (ligadosPorMotivoForte(ra, rb)) {
      await db.query("rollback");
      return { ok: false, motivo: "par_forte" };
    }

    const exists = await db.query(
      `select 1 from public.merge_queue
        where organization_id = $1
          and status = 'discarded'
          and reason = 'nao_sao_a_mesma'
          and candidates = $2::uuid[]
        limit 1`,
      [org, [a, b]],
    );
    if (exists.rows.length > 0) {
      await db.query("commit");
      return { ok: true, criada: false, candidatos: candidatesLocal };
    }

    await db.query(
      `insert into public.merge_queue
         (organization_id, candidates, reason, status, resolved_by_user_id, resolved_at, trigger_payload)
       values ($1, $2::uuid[], 'nao_sao_a_mesma', 'discarded', $3, now(), '{}'::jsonb)`,
      [org, [a, b], args.userId],
    );
    await db.query("commit");
    return { ok: true, criada: true, candidatos: candidatesLocal };
  } catch (err) {
    errorInTransaction = err instanceof Error ? err : new Error(String(err));
    throw err;
  } finally {
    db.release(errorInTransaction);
  }
}

export function fichaVivaDe(id: string, mapLocal: ReadonlyMap<string, string | null>): string {
  let current = id;
  const seenItems = new Set<string>([id]);
  for (let skip = 0; skip < SKIPS_OF_MERGE; skip++) {
    const next = mapLocal.get(current);
    if (!next) return current;
    if (seenItems.has(next)) return current;
    seenItems.add(next);
    current = next;
  }
  return current;
}

export async function lerParesDispensados(
  admin: SupabaseClient,
  organizationId: string,
): Promise<Set<string>> {
  const pairs: string[][] = [];
  while (pairs.length < LIMIT_OF_DISMISSALS) {
    const start = pairs.length;
    const { data, error } = await admin
      .from("merge_queue")
      .select("id, candidates")
      .eq("organization_id", organizationId)
      .eq("status", "discarded")
      .eq("reason", REASON_OF_DISMISSAL)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(start, start + SIZE_OF_PAGE_OF_DISMISSALS - 1);
    if (error) throw new Error(error.message);
    const batch = (data ?? []) as Array<{ candidates: string[] }>;
    if (batch.length === 0) break;
    for (const rowLocal of batch) pairs.push(rowLocal.candidates);
  }

  const mapLocal2 = new Map<string, string | null>();
  let pendingItems = [...new Set(pairs.flat())];
  for (let round = 0; round < SKIPS_OF_MERGE && pendingItems.length > 0; round++) {
    const nextItems = new Set<string>();
    for (let i = 0; i < pendingItems.length; i += BATCH_OF_CONTACTS) {
      const batchLocal = pendingItems.slice(i, i + BATCH_OF_CONTACTS);
      const { data, error } = await admin
        .from("contacts")
        .select("id, is_merged_into")
        .eq("organization_id", organizationId)
        .in("id", batchLocal);
      if (error) throw new Error(error.message);
      for (const rowLocal2 of (data ?? []) as Array<{ id: string; is_merged_into: string | null }>) {
        mapLocal2.set(rowLocal2.id, rowLocal2.is_merged_into);
        if (rowLocal2.is_merged_into && !mapLocal2.has(rowLocal2.is_merged_into)) {
          nextItems.add(rowLocal2.is_merged_into);
        }
      }
    }
    pendingItems = [...nextItems];
  }

  const dismissed = new Set<string>();
  for (const pair of pairs) {
    const [a, b] = pair;
    if (!a || !b) continue;
    const liveA = fichaVivaDe(a, mapLocal2);
    const liveB = fichaVivaDe(b, mapLocal2);
    if (liveA === liveB) continue;
    dismissed.add(parDeContatos(liveA, liveB));
  }
  return dismissed;
}
