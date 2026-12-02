import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { marcarAgendamentoHandler } from "@/app/api/v1/agenda/agendamentos/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";

import { pgComoSupabase } from "../pg-como-supabase";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  host: "127.0.0.1",
  port: PORT,
  user: "postgres",
  password: "postgres",
  database: "postgres",
});
const db = pgComoSupabase(pool);

const ORG = "ca1e0da0-0000-4000-8000-00000000000a";
const ORG_B = "ca1e0da0-0000-4000-8000-00000000000b";
const OWNER = "ca1e0da0-1111-4000-8000-00000000000a";

let contactOfVitima = "";
let contactOwn = "";
let typeOf = "";

function ctxOfAgentOf(): HandlerCtx {
  return {
    organization_id: ORG,
    actor: { type: "ai_agent", id: "run-de-a", role: "agent" },
    requestId: "req-agenda-cross-tenant",
  };
}


function nextWednesday(): string {
  const d = new Date("2026-09-02T13:00:00.000Z");
  return d.toISOString();
}

beforeAll(async () => {
  for (const [id, slug] of [
    [ORG, "agenda-cross-a"],
    [ORG_B, "agenda-cross-b"],
  ] as const) {
    await pool.query(
      `insert into organizations (id, slug, legal_name, display_name)
       values ($1, $2, 'Cross Agenda LTDA', 'Cross Agenda') on conflict (id) do nothing`,
      [id, slug],
    );
  }

  await pool.query(
    `insert into auth.users (id, email) values ($1, 'dono-a@invariant.test')
     on conflict (id) do nothing`,
    [OWNER],
  );
  await pool.query(
    `insert into user_organizations (user_id, organization_id, role)
     values ($1, $2, 'admin') on conflict do nothing`,
    [OWNER, ORG],
  );
  await pool.query(
    `insert into attendant_availability (organization_id, user_id, schedule)
     values ($1, $2, $3::jsonb) on conflict (organization_id, user_id) do update set schedule = excluded.schedule`,
    [
      ORG,
      OWNER,
      JSON.stringify({
        timezone: "America/Sao_Paulo",
        windows: [1, 2, 3, 4, 5].map((dow) => ({ dow, start: "09:00", end: "18:00" })),
      }),
    ],
  );

  const type = await pool.query<{ id: string }>(
    `insert into calendar_event_types
       (organization_id, slug, name, duration_minutes, default_owner_user_id, is_active)
     values ($1, 'cross-consulta', 'Consulta Cross', 30, $2, true) returning id`,
    [ORG, OWNER],
  );
  typeOf = type.rows[0]!.id;

  const vitima = await pool.query<{ id: string }>(
    `insert into contacts (organization_id, name) values ($1, 'Cliente da B') returning id`,
    [ORG_B],
  );
  contactOfVitima = vitima.rows[0]!.id;

  const own = await pool.query<{ id: string }>(
    `insert into contacts (organization_id, name) values ($1, 'Cliente da A') returning id`,
    [ORG],
  );
  contactOwn = own.rows[0]!.id;
});

afterAll(async () => {
  await pool.end();
});

describe("the contact of the other organization", () => {
  it("the stage is set — without this, the cases below measure the void", () => {
    expect(contactOfVitima).not.toBe("");
    expect(contactOwn).not.toBe("");
    expect(typeOf).not.toBe("");
    expect(contactOfVitima).not.toBe(contactOwn);
  });

  it("CONTROL: A’s contact PASSES verification — the refusal is by ORG, not by everything", async () => {
    const error = (await marcarAgendamentoHandler(db, ctxOfAgentOf(), {
      event_type_id: typeOf,
      starts_at: nextWednesday(),
      contact_id: contactOwn,
    } as never).then(
      () => null,
      (e: unknown) => e,
    )) as { code?: string } | null;



    if (error) {
      expect(
        error.code,
        "o contato da PRÓPRIA organização foi recusado como inexistente — a " +
          "verificação está filtrando por algo que não é a organização",
      ).not.toBe("not_found");
    }
  });

  it("DO NOT make an appointment with B’s contact — and the refusal is `not_found`", async () => {
    const before = await pool.query<{ n: string }>(
      `select count(*) as n from calendar_appointments where contact_id = $1`,
      [contactOfVitima],
    );

    const error = (await marcarAgendamentoHandler(db, ctxOfAgentOf(), {
      event_type_id: typeOf,
      starts_at: nextWednesday(),
      contact_id: contactOfVitima,
    } as never).then(
      () => null,
      (e: unknown) => e,
    )) as { code?: string } | null;

    expect(error, "o agente de A marcou consulta para o cliente da B").not.toBeNull();
    expect(
      error?.code,
      "recusou, mas por outro motivo — e o par com o controle acima é o que prova " +
        "que a recusa é pela ORGANIZAÇÃO do contato",
    ).toBe("not_found");

    const after = await pool.query<{ n: string }>(
      `select count(*) as n from calendar_appointments where contact_id = $1`,
      [contactOfVitima],
    );
    expect(
      after.rows[0]!.n,
      "o handler recusou e a linha nasceu mesmo assim — a recusa veio DEPOIS do INSERT",
    ).toBe(before.rows[0]!.n);
  });
});
