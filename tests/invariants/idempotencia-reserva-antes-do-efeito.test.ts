
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { comIdempotencia, hashDoCorpo, JANELA_DA_RESERVA_MS } from "@/lib/api/idempotency";
import { pgComoSupabase } from "../pg-como-supabase";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 4,
});

const ORG = "c0115a00-0000-4000-8000-000000000778";
const ENDPOINT = "/api/v1/message-templates";
const BODY = { title: "corrida" };
const HASH = hashDoCorpo(BODY);

beforeAll(async () => {
  await pool.query(
    `insert into public.organizations (id, slug, legal_name, display_name)
     values ($1, 'inv-idem-778', 'Idem 778', 'Idem 778') on conflict do nothing`,
    [ORG],
  );
});

afterAll(async () => {
  await pool.end();
});

async function writeRow(
  key: string,
  status: number | null,
  body: unknown,
  deadline: string,
): Promise<void> {
  await pool.query(
    `insert into public.idempotency_keys
       (organization_id, key, endpoint, request_hash, status_code, response_body, expires_at)
     values ($1, $2, $3, decode($4, 'hex'), $5, $6, date_trunc('second', ${deadline}))`,
    [ORG, key, ENDPOINT, HASH, status, body === null ? null : JSON.stringify(body)],
  );
}

async function rowsOfKey(key: string): Promise<Array<{ status_code: number | null; n: Buffer }>> {
  const { rows } = await pool.query(
    `select status_code, request_hash as n from public.idempotency_keys
      where organization_id = $1 and key = $2 and endpoint = $3`,
    [ORG, key, ENDPOINT],
  );
  return rows;
}

describe("idempotence — the reserve closes the race (real bank)", () => {
  it("1. two SIMULTANEOUS requests with the same key: the effect happens ONCE", async () => {
    const key = randomUUID();
    const db = pgComoSupabase(pool);
    let effects = 0;


    const execute = async () => {
      effects += 1;
      await new Promise((r) => setTimeout(r, 400));
      return { resposta: { id: "t-1" }, status: 201 };
    };
    const entry = { db, organizationId: ORG, endpoint: ENDPOINT, chave: key, corpo: BODY, executar: execute };

    const outcomes = await Promise.all([
      comIdempotencia(entry),
      comIdempotencia(entry),
    ]);

    expect(effects).toBe(1);
    expect(outcomes.map((d) => d.tipo).sort()).toEqual(["em_curso", "executou"]);
    expect(outcomes.find((d) => d.tipo === "executou")).toMatchObject({
      resposta: { id: "t-1" },
      status: 201,
    });
  });

  it("2. rereading the receipt is REPLAY, not conflict — the column is a real bytea", async () => {
    const key = randomUUID();
    const db = pgComoSupabase(pool);
    let effects = 0;

    const execute = async () => {
      effects += 1;
      return { resposta: { id: "t-2" }, status: 201 };
    };
    const entry = { db, organizationId: ORG, endpoint: ENDPOINT, chave: key, corpo: BODY, executar: execute };

    expect(await comIdempotencia(entry)).toEqual({
      tipo: "executou",
      resposta: { id: "t-2" },
      status: 201,
    });



    expect(await comIdempotencia(entry)).toEqual({
      tipo: "replay",
      resposta: { id: "t-2" },
      status: 201,
    });
    expect(effects).toBe(1);

    const rowsLocal = await rowsOfKey(key);
    expect(rowsLocal).toHaveLength(1);


    expect(rowsLocal[0]!.n.length).toBe(32);
    expect(rowsLocal[0]!.n.toString("hex")).toBe(HASH);
  });

  it("3. VIVA reservation of another request is not overridden: in_progress, no effect", async () => {
    const key = randomUUID();
    await writeRow(key, null, null, `now() + interval '${JANELA_DA_RESERVA_MS / 1000} seconds'`);

    const db = pgComoSupabase(pool);
    let effects = 0;
    const outcome = await comIdempotencia({
      db,
      organizationId: ORG,
      endpoint: ENDPOINT,
      chave: key,
      corpo: BODY,
      executar: async () => {
        effects += 1;
        return { resposta: { id: "t-3" }, status: 201 };
      },
    });

    expect(outcome).toEqual({ tipo: "em_curso" });
    expect(effects).toBe(0);
  });

  it("4. EXPIRED reservation does not lock the key: whoever arrives later takes possession and executes", async () => {
    const key = randomUUID();
    await writeRow(key, null, null, "now() - interval '5 minutes'");

    const db = pgComoSupabase(pool);
    let effects = 0;
    const outcome = await comIdempotencia({
      db,
      organizationId: ORG,
      endpoint: ENDPOINT,
      chave: key,
      corpo: BODY,
      executar: async () => {
        effects += 1;
        return { resposta: { id: "t-4" }, status: 201 };
      },
    });

    expect(effects).toBe(1);
    expect(outcome).toMatchObject({ tipo: "executou", status: 201 });


    const rowsLocal = await rowsOfKey(key);
    expect(rowsLocal).toHaveLength(1);
    expect(rowsLocal[0]!.status_code).toBe(201);
  });

  it("5. EXPIRED receipt does not count (24h window): new operation, and the line continues ONE", async () => {
    const key = randomUUID();
    await writeRow(key, 201, { id: "velho" }, "now() - interval '1 hour'");

    const db = pgComoSupabase(pool);
    const outcome = await comIdempotencia({
      db,
      organizationId: ORG,
      endpoint: ENDPOINT,
      chave: key,
      corpo: BODY,
      executar: async () => ({ resposta: { id: "t-5" }, status: 201 }),
    });

    expect(outcome).toEqual({ tipo: "executou", resposta: { id: "t-5" }, status: 201 });
    const rowsLocal = await rowsOfKey(key);
    expect(rowsLocal).toHaveLength(1);
    expect(rowsLocal[0]!.status_code).toBe(201);
  });

  it("6. DIFFERENT body with the same key: conflict, and the effect does not rotate", async () => {
    const key = randomUUID();
    await writeRow(key, 201, { id: "t-6" }, "now() + interval '1 hour'");

    const db = pgComoSupabase(pool);
    let effects = 0;
    const outcome = await comIdempotencia({
      db,
      organizationId: ORG,
      endpoint: ENDPOINT,
      chave: key,
      corpo: { title: "outro corpo" },
      executar: async () => {
        effects += 1;
        return { resposta: { id: "t-6" }, status: 201 };
      },
    });

    expect(outcome).toEqual({ tipo: "conflito" });
    expect(effects).toBe(0);
  });
});
