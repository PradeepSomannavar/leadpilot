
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
const CORPO = { title: "corrida" };
const HASH = hashDoCorpo(CORPO);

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

async function gravarLinha(
  chave: string,
  status: number | null,
  corpo: unknown,
  prazo: string,
): Promise<void> {
  await pool.query(
    `insert into public.idempotency_keys
       (organization_id, key, endpoint, request_hash, status_code, response_body, expires_at)
     values ($1, $2, $3, decode($4, 'hex'), $5, $6, date_trunc('second', ${prazo}))`,
    [ORG, chave, ENDPOINT, HASH, status, corpo === null ? null : JSON.stringify(corpo)],
  );
}

async function linhasDaChave(chave: string): Promise<Array<{ status_code: number | null; n: Buffer }>> {
  const { rows } = await pool.query(
    `select status_code, request_hash as n from public.idempotency_keys
      where organization_id = $1 and key = $2 and endpoint = $3`,
    [ORG, chave, ENDPOINT],
  );
  return rows;
}

describe("idempotência — a reserva fecha a corrida (banco real)", () => {
  it("1. duas requisições SIMULTÂNEAS com a mesma chave: o efeito acontece UMA vez", async () => {
    const chave = randomUUID();
    const db = pgComoSupabase(pool);
    let efeitos = 0;

    // O efeito segura a reserva: é a janela em que a segunda requisição chega.
    const executar = async () => {
      efeitos += 1;
      await new Promise((r) => setTimeout(r, 400));
      return { resposta: { id: "t-1" }, status: 201 };
    };
    const entrada = { db, organizationId: ORG, endpoint: ENDPOINT, chave, corpo: CORPO, executar };

    const desfechos = await Promise.all([
      comIdempotencia(entrada),
      comIdempotencia(entrada),
    ]);

    expect(efeitos).toBe(1);
    expect(desfechos.map((d) => d.tipo).sort()).toEqual(["em_curso", "executou"]);
    expect(desfechos.find((d) => d.tipo === "executou")).toMatchObject({
      resposta: { id: "t-1" },
      status: 201,
    });
  });

  it("2. a releitura do recibo é REPLAY, e não conflito — a coluna é bytea de verdade", async () => {
    const chave = randomUUID();
    const db = pgComoSupabase(pool);
    let efeitos = 0;

    const executar = async () => {
      efeitos += 1;
      return { resposta: { id: "t-2" }, status: 201 };
    };
    const entrada = { db, organizationId: ORG, endpoint: ENDPOINT, chave, corpo: CORPO, executar };

    expect(await comIdempotencia(entrada)).toEqual({
      tipo: "executou",
      resposta: { id: "t-2" },
      status: 201,
    });

    // O transporte do hash é o que este caso mede: com o hex cru, o Postgres
    // grava 64 bytes ASCII e a classificação vira `conflito`.
    expect(await comIdempotencia(entrada)).toEqual({
      tipo: "replay",
      resposta: { id: "t-2" },
      status: 201,
    });
    expect(efeitos).toBe(1);

    const linhas = await linhasDaChave(chave);
    expect(linhas).toHaveLength(1);
    // 32 bytes = o sha256 DECODIFICADO, como as funções SQL do repo gravam
    // (`decode(p_hash, 'hex')`). 64 seria o texto hexadecimal.
    expect(linhas[0]!.n.length).toBe(32);
    expect(linhas[0]!.n.toString("hex")).toBe(HASH);
  });

  it("3. reserva VIVA de outra requisição não é atropelada: em_curso, sem efeito", async () => {
    const chave = randomUUID();
    await gravarLinha(chave, null, null, `now() + interval '${JANELA_DA_RESERVA_MS / 1000} seconds'`);

    const db = pgComoSupabase(pool);
    let efeitos = 0;
    const desfecho = await comIdempotencia({
      db,
      organizationId: ORG,
      endpoint: ENDPOINT,
      chave,
      corpo: CORPO,
      executar: async () => {
        efeitos += 1;
        return { resposta: { id: "t-3" }, status: 201 };
      },
    });

    expect(desfecho).toEqual({ tipo: "em_curso" });
    expect(efeitos).toBe(0);
  });

  it("4. reserva VENCIDA não tranca a chave: quem chega depois toma posse e executa", async () => {
    const chave = randomUUID();
    await gravarLinha(chave, null, null, "now() - interval '5 minutes'");

    const db = pgComoSupabase(pool);
    let efeitos = 0;
    const desfecho = await comIdempotencia({
      db,
      organizationId: ORG,
      endpoint: ENDPOINT,
      chave,
      corpo: CORPO,
      executar: async () => {
        efeitos += 1;
        return { resposta: { id: "t-4" }, status: 201 };
      },
    });

    expect(efeitos).toBe(1);
    expect(desfecho).toMatchObject({ tipo: "executou", status: 201 });
    // A MESMA linha: a reserva vencida é reescrita, não duplicada — o índice
    // único não deixa a chave ter dois donos.
    const linhas = await linhasDaChave(chave);
    expect(linhas).toHaveLength(1);
    expect(linhas[0]!.status_code).toBe(201);
  });

  it("5. recibo VENCIDO não conta (a janela de 24h): operação nova, e a linha continua UMA", async () => {
    const chave = randomUUID();
    await gravarLinha(chave, 201, { id: "velho" }, "now() - interval '1 hour'");

    const db = pgComoSupabase(pool);
    const desfecho = await comIdempotencia({
      db,
      organizationId: ORG,
      endpoint: ENDPOINT,
      chave,
      corpo: CORPO,
      executar: async () => ({ resposta: { id: "t-5" }, status: 201 }),
    });

    expect(desfecho).toEqual({ tipo: "executou", resposta: { id: "t-5" }, status: 201 });
    const linhas = await linhasDaChave(chave);
    expect(linhas).toHaveLength(1);
    expect(linhas[0]!.status_code).toBe(201);
  });

  it("6. corpo DIFERENTE com a mesma chave: conflito, e o efeito não roda", async () => {
    const chave = randomUUID();
    await gravarLinha(chave, 201, { id: "t-6" }, "now() + interval '1 hour'");

    const db = pgComoSupabase(pool);
    let efeitos = 0;
    const desfecho = await comIdempotencia({
      db,
      organizationId: ORG,
      endpoint: ENDPOINT,
      chave,
      corpo: { title: "outro corpo" },
      executar: async () => {
        efeitos += 1;
        return { resposta: { id: "t-6" }, status: 201 };
      },
    });

    expect(desfecho).toEqual({ tipo: "conflito" });
    expect(efeitos).toBe(0);
  });
});
