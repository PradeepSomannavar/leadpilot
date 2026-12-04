

import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";


export function chaveDaRequisicao(req: Request): string | null {
  return req.headers.get("Idempotency-Key") ?? req.headers.get("idempotency-key");
}


export const TTL_MS = 24 * 60 * 60 * 1000;


export const JANELA_DA_RESERVA_MS = 60 * 1000;

export type Recibo = {

  request_hash: unknown;

  status_code: number | null;
  response_body: unknown;
};


type KeyRow = Recibo & { id: string; expires_at: string };

/**
 * Hash do corpo da requisição. É o que distingue "mesma operação" de "mesma
 * chave, operação diferente" — e a única coisa que autoriza devolver a …
 */
export function hashDoCorpo(body: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(sort(body)))
    .digest("hex");
}

function sort(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sort);
  if (value && typeof value === "object") {
    const output: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      output[key] = sort((value as Record<string, unknown>)[key]);
    }
    return output;
  }
  return value;
}


export function hashDaColuna(hashHex: string): string {
  return `\\x${hashHex}`;
}


export function hashLido(value: unknown): string | null {
  if (typeof value === "string") {
    return (value.startsWith("\\x") ? value.slice(2) : value).toLowerCase();
  }
  if (Buffer.isBuffer(value)) return value.toString("hex");
  return null;
}

export type DesfechoIdempotente<T> =
  | { tipo: "executou"; resposta: T; status: number }
  /** A resposta gravada da primeira execução, devolvida sem reexecutar. */
  | { tipo: "replay"; resposta: T; status: number }
  /** Mesma chave, corpo diferente: o chamador responde 409. */
  | { tipo: "conflito" }
  /**
   * Mesma chave, mesmo corpo, primeira execução AINDA em curso: a chave está
   * reservada e a resposta ainda não existe, então não há o que devolver nem
   * por que reexecutar. O chamador responde 409 `idempotency_in_progress`.
   */
  | { tipo: "em_curso" };

export type EntradaDaIdempotencia<T> = {
  /** Cliente Supabase com sessão. A policy `idempotency_tenant` cobre a org. */
  db: SupabaseClient;
  organizationId: string;
  endpoint: string;
  chave: string;

  corpo: unknown;

  executar: () => Promise<{ resposta: T; status: number }>;

  agora?: () => Date;
};


const COLUMNS = "id, request_hash, status_code, response_body, expires_at";

export async function comIdempotencia<T>(
  input: EntradaDaIdempotencia<T>,
): Promise<DesfechoIdempotente<T>> {
  const { db, organizationId, endpoint, chave: key, corpo: body, executar: execute } = input;
  const now = input.agora ?? (() => new Date());
  const hash = hashDoCorpo(body);


  const readRow = async (liveOnly: boolean): Promise<KeyRow | null> => {
    const query = db
      .from("idempotency_keys")
      .select(COLUMNS)
      .eq("organization_id", organizationId)
      .eq("key", key)
      .eq("endpoint", endpoint);
    const withWindow = liveOnly
      ? query.gt("expires_at", now().toISOString())
      : query;
    const { data } = await withWindow.maybeSingle();
    return (data as KeyRow | null) ?? null;
  };


  const classify = (row: KeyRow): DesfechoIdempotente<T> => {
    if (hashLido(row.request_hash) !== hash) return { tipo: "conflito" };
    if (row.status_code === null) return { tipo: "em_curso" };
    return { tipo: "replay", resposta: row.response_body as T, status: row.status_code };
  };

  const previous = await readRow(true);
  if (previous) return classify(previous);

  const expiresAt = new Date(now().getTime() + JANELA_DA_RESERVA_MS).toISOString();
  const { error: fallbackError } = await db.from("idempotency_keys").insert({
    organization_id: organizationId,
    key: key,
    endpoint,
    request_hash: hashDaColuna(hash),
    status_code: null,
    response_body: null,
    expires_at: expiresAt,
  });



  if (fallbackError && (fallbackError as { code?: string }).code === "23505") {
    const row = await readRow(false);


    if (!row) return { tipo: "em_curso" };

    if (new Date(row.expires_at).getTime() > now().getTime()) return classify(row);



    const { data: tookOwnership } = await db
      .from("idempotency_keys")
      .update({
        request_hash: hashDaColuna(hash),
        status_code: null,
        response_body: null,
        expires_at: expiresAt,
      })
      .eq("id", row.id)
      .eq("expires_at", row.expires_at)
      .select("id")
      .maybeSingle();
    if (!tookOwnership) return { tipo: "em_curso" };
  }

  let effect: { resposta: T; status: number };
  try {
    effect = await execute();
  } catch (error) {

    await db
      .from("idempotency_keys")
      .update({ expires_at: now().toISOString() })
      .eq("organization_id", organizationId)
      .eq("key", key)
      .eq("endpoint", endpoint)
      .eq("request_hash", hashDaColuna(hash));
    throw error;
  }
  const { resposta: response, status } = effect;



  await db
    .from("idempotency_keys")
    .update({
      status_code: status,
      response_body: response as unknown as Record<string, unknown>,
      expires_at: new Date(now().getTime() + TTL_MS).toISOString(),
    })
    .eq("organization_id", organizationId)
    .eq("key", key)
    .eq("endpoint", endpoint)
    .eq("request_hash", hashDaColuna(hash));

  return { tipo: "executou", resposta: response, status };
}
