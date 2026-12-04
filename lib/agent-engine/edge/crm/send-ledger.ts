import { ApiError } from "@/lib/api/types";
import { OrgNaoOperanteError } from "@/lib/organizacao/operante";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Queryable } from "../../queue/queue";

export type SendLedgerStatus = "requested" | "accepted" | "queued" | "vetoed" | "failed";
export type SendOutcome =
  | { kind: "sent"; idempotencyKey: string; crmMessageId: string }
  | {
      kind: "already_sent" | "queued" | "failed";
      idempotencyKey: string;
      crmMessageId: string | null;
    }
  | { kind: "blocked"; idempotencyKey: string };
export type Intent = { tenantId: string; leadId: string | null; jobId: string; seq: number; body: string };
export type Row = {
  id: string;
  status: SendLedgerStatus;
  crm_message_id: string | null;

  media_storage_path?: string | null;
};
export interface LedgerStore {
  create(input: Intent, hash: string): Promise<string>;
  find(input: Intent): Promise<Row | null>;
  rotate(input: Intent, hash: string): Promise<string>;

  message(org: string, key: string): Promise<{ id: string; status: string } | null>;
  update(
    org: string,
    key: string,
    status: SendLedgerStatus,
    id: string | null,
    error: string | null,
  ): Promise<void>;

  setMediaPath(org: string, key: string, path: string): Promise<string>;
}

/** O hash que identifica o CORPO desta tentativa — nunca o corpo em si (PII) chega ao ledger. */
export function bodyHash(body: string): string {
  return createHash("sha256").update(body).digest("hex");
}

type KeyResolution =
  | { kind: "key"; key: string; row: Row | null }
  | { kind: "already_sent"; key: string; crmMessageId: string | null }
  | { kind: "blocked"; key: string };

export async function resolverChaveDoLedger(
  store: LedgerStore,
  input: Intent,
  hash: string,
): Promise<KeyResolution> {
  try {
    const key = await store.create(input, hash);
    return { kind: "key", key, row: null };
  } catch (error) {
    if (!(error && typeof error === "object" && "code" in error && error.code === "23505"))
      throw error;
    const prior = await store.find(input);
    if (!prior) throw new Error("send_ledger_missing");
    if (prior.status === "accepted")
      return { kind: "already_sent", key: prior.id, crmMessageId: prior.crm_message_id };
    if (prior.status === "vetoed") return { kind: "blocked", key: prior.id };
    if (prior.status === "failed") return { kind: "key", key: await store.rotate(input, hash), row: null };
    return { kind: "key", key: prior.id, row: prior };
  }
}


export async function sendWithLedger(
  store: LedgerStore,
  input: Intent,
  send: (key: string, messageId: string) => Promise<{ id: string; status: string }>,
): Promise<SendOutcome> {
  const hash = bodyHash(input.body);
  const resolution = await resolverChaveDoLedger(store, input, hash);
  if (resolution.kind === "already_sent")
    return { kind: "already_sent", idempotencyKey: resolution.key, crmMessageId: resolution.crmMessageId };
  if (resolution.kind === "blocked") return { kind: "blocked", idempotencyKey: resolution.key };
  const key = resolution.key;


  const existing = resolution.row ? await store.message(input.tenantId, key) : null;
  let message = existing;
  if (!message || message.status === "queued") {
    try {
      message = await send(key, existing?.id ?? key);
    } catch (error) {


      if (error instanceof OrgNaoOperanteError) throw error;
      if (error instanceof ApiError && error.status === 403) {
        await store.update(input.tenantId, key, "vetoed", null, "handler 403");
        return { kind: "blocked", idempotencyKey: key };
      }
      throw error;
    }
  }
  const status: SendLedgerStatus = ["sent", "delivered", "read"].includes(message.status)
    ? "accepted"
    : message.status === "failed"
      ? "failed"
      : "queued";
  await store.update(
    input.tenantId,
    key,
    status,
    message.id,
    status === "failed" ? "handler marked the message as failed" : null,
  );
  return status === "accepted"
    ? { kind: "sent", idempotencyKey: key, crmMessageId: message.id }
    : { kind: status, idempotencyKey: key, crmMessageId: message.id };
}

export async function reconcileAcceptedSend(
  db: Queryable, input: { tenantId: string; jobId: string; seq: number },
): Promise<boolean> {
  const store = pgSendLedger(db);
  const prior = await store.find({ ...input, leadId: null, body: "" });
  if (!prior) return false;
  if (prior.status === "accepted") return true;
  const message = await store.message(input.tenantId, prior.id);
  if (!message || !["sent", "delivered", "read"].includes(message.status)) return false;
  await store.update(input.tenantId, prior.id, "accepted", message.id, null);
  return true;
}
export function pgSendLedger(db: Queryable): LedgerStore {
  return {
    async create(i, hash) {
      const { rows } = await db.query<{ id: string }>(
        "insert into send_ledger (organization_id, contact_id, job_id, seq, body_hash) values ($1, $2, $3, $4, $5) returning id",
        [i.tenantId, i.leadId, i.jobId, i.seq, hash],
      );
      if (!rows[0]) throw new Error("send_ledger_insert_missing");
      return rows[0].id;
    },
    async find(i) {
      const { rows } = await db.query<Row>(
        "select * from send_ledger where organization_id=$1 and job_id=$2 and seq=$3",
        [i.tenantId, i.jobId, i.seq],
      );
      return rows[0] ?? null;
    },
    async rotate(i, hash) {

      const { rows } = await db.query<{ id: string }>(
        "update send_ledger set id=gen_random_uuid(),status='requested',body_hash=$4,crm_message_id=null,last_error=null,media_storage_path=null,updated_at=now() where organization_id=$1 and job_id=$2 and seq=$3 returning id",
        [i.tenantId, i.jobId, i.seq, hash],
      );
      if (!rows[0]) throw new Error("send_ledger_rotation_missing");
      return rows[0].id;
    },
    async message(org, key) {
      const { rows } = await db.query<{ id: string; status: string }>(
        "select id,status from messages where organization_id=$1 and id=$2",
        [org, key],
      );
      if (rows[0]) return rows[0];
      const legacy = await db.query<{ id: string; status: string }>(
        "select id,status from messages where organization_id=$1 and metadata->>'idempotency_key'=$2 limit 1",
        [org, key],
      );
      return legacy.rows[0] ?? null;
    },
    async update(org, key, status, id, error) {
      await db.query(
        "update send_ledger set status=$3,crm_message_id=coalesce($4,crm_message_id),last_error=$5,updated_at=now() where organization_id=$1 and id=$2",
        [org, key, status, id, error],
      );
    },
    async setMediaPath(org, key, path) {
      const { rows } = await db.query<{ media_storage_path: string }>(
        "update send_ledger set media_storage_path=coalesce(media_storage_path,$3),updated_at=now() where organization_id=$1 and id=$2 returning media_storage_path",
        [org, key, path],
      );
      if (!rows[0]) throw new Error("send_ledger_set_media_path_missing");
      return rows[0].media_storage_path;
    },
  };
}
export function supabaseSendLedger(db: SupabaseClient): LedgerStore {
  return {
    async create(i, hash) {
      const { data, error } = await db
        .from("send_ledger")
        .insert({
          organization_id: i.tenantId,
          contact_id: i.leadId,
          job_id: i.jobId,
          seq: i.seq,
          body_hash: hash,
        })
        .select("id")
        .single();
      if (error) throw error;
      return data.id;
    },
    async find(i) {
      const { data, error } = await db
        .from("send_ledger")
        .select("id,status,crm_message_id,media_storage_path")
        .eq("organization_id", i.tenantId)
        .eq("job_id", i.jobId)
        .eq("seq", i.seq)
        .maybeSingle();
      if (error) throw error;
      return data as Row | null;
    },
    async rotate(i, hash) {


      const { data, error } = await db
        .from("send_ledger")
        .update({
          id: crypto.randomUUID(),
          status: "requested",
          body_hash: hash,
          crm_message_id: null,
          last_error: null,
          media_storage_path: null,
          updated_at: new Date().toISOString(),
        })
        .eq("organization_id", i.tenantId)
        .eq("job_id", i.jobId)
        .eq("seq", i.seq)
        .select("id")
        .single();
      if (error) throw error;
      return data.id;
    },
    async message(org, key) {
      const byId = await db
        .from("messages")
        .select("id,status")
        .eq("organization_id", org)
        .eq("id", key)
        .maybeSingle();
      if (byId.error) throw byId.error;
      if (byId.data) return byId.data;
      const { data, error } = await db
        .from("messages")
        .select("id,status")
        .eq("organization_id", org)
        .eq("metadata->>idempotency_key", key)
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
    async update(org, key, status, id, errorText) {
      const { error } = await db
        .from("send_ledger")
        .update({
          status,
          ...(id ? { crm_message_id: id } : {}),
          last_error: errorText,
          updated_at: new Date().toISOString(),
        })
        .eq("organization_id", org)
        .eq("id", key);
      if (error) throw error;
    },
    async setMediaPath(org, key, path) {


      const current = await db
        .from("send_ledger")
        .select("media_storage_path")
        .eq("organization_id", org)
        .eq("id", key)
        .maybeSingle();
      if (current.error) throw current.error;
      if (current.data?.media_storage_path) return current.data.media_storage_path as string;
      const { data, error } = await db
        .from("send_ledger")
        .update({ media_storage_path: path, updated_at: new Date().toISOString() })
        .eq("organization_id", org)
        .eq("id", key)
        .select("media_storage_path")
        .single();
      if (error) throw error;
      return data.media_storage_path as string;
    },
  };
}

export const MOTIVO_DO_VETO_DA_TRAVA_DE_REPETICAO =
  "The repetition safeguard (anti-ban) held this send: the same text has already gone out {n} time(s) from this number. Vary the text before resending.";


export const MOTIVO_DO_PASSO_SEM_ENVIO =
  "The assistant finished this step without sending a message. Review the next step.";


function repetitionVetoCount(trace: unknown): number | null {
  if (!Array.isArray(trace)) return null;
  for (const input of trace) {
    if (typeof input !== "object" || input === null) continue;
    const record = input as { code?: unknown; detail?: unknown };
    if (record.code !== "mass_identical") continue;
    const detail = record.detail as { matchCount?: unknown } | undefined;
    const count = detail?.matchCount;
    if (typeof count === "number" && Number.isFinite(count) && count > 0) return count;
  }
  return null;
}


async function holdVetoReason(db: Queryable, org: string, job: string): Promise<string | null> {
  const { rows } = await db.query<{ vetoed_code: string | null; trace: unknown }>(
    `select vetoed_code, trace from before_send_traces
      where organization_id=$1 and job_id=$2 and vetoed_code is not null
      order by created_at desc
      limit 1`,
    [org, job],
  );
  const row = rows[0];
  if (row?.vetoed_code !== "mass_identical") return null;
  const count = repetitionVetoCount(row.trace);
  if (count === null) return null;
  return MOTIVO_DO_VETO_DA_TRAVA_DE_REPETICAO.replace("{n}", String(count));
}


export async function resultadoDoEnvioDoFollowup(
  db: Queryable,
  org: string,
  job: string,
): Promise<{ kind: "sent" } | { kind: "skipped"; reason: string }> {
  const { rows } = await db.query<{ status: string }>(
    "select status from send_ledger where organization_id=$1 and job_id=$2",
    [org, job],
  );
  if (!rows.length) {


    const vetoReason = await holdVetoReason(db, org, job);
    return {
      kind: "skipped",
      reason: vetoReason ?? MOTIVO_DO_PASSO_SEM_ENVIO,
    };
  }
  if (rows.every((row) => row.status === "vetoed"))
    return { kind: "skipped", reason: "The sending was refused by the service rules." };
  if (rows.some((row) => row.status !== "accepted")) throw new Error("followup_message_not_sent");
  return { kind: "sent" };
}
