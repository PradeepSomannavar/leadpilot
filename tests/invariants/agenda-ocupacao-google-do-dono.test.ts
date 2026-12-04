import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { GOV_AGENT_A, GOV_AGENT_B, GOV_MANAGER, GOV_ORG, seedGov } from "./gov-helpers";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 4,
});

const ORGNEIGHBOR = randomUUID();
const USERDANEIGHBOR = randomUUID();
const CONNECTION_OF_OWNER = randomUUID();
const CONNECTION_OF_MANAGER = randomUUID();

const TITULO_SIGILOSO = "Cirurgia sigilosa — paciente Fulano";
const START = "2030-03-12T13:00:00.000Z";
const END = "2030-03-12T14:00:00.000Z";
const WINDOW: [string, string] = ["2030-03-12T12:00:00.000Z", "2030-03-12T15:00:00.000Z"];

const OCCUPANCY = "select * from public.fn_agenda_ocupacao_google_do_dono($1, $2, $3, $4)";
const CONNECTIONS = "select * from public.fn_agenda_conexoes_google_do_dono($1, $2)";

const JOIN_DIRECT = `
  select e.starts_at from public.calendar_selected_external_events e
    join public.calendar_connections c on c.id = e.connection_id
   where e.organization_id = $1 and c.user_id = $2
     and e.starts_at < $4 and e.ends_at > $3`;

type Actor = { tipo: "usuario"; id: string } | { tipo: "anon" } | { tipo: "service_role" };

async function as(actor: Actor, sqlText: string, args: unknown[]) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    if (actor.tipo === "usuario") {
      await client.query("set local role authenticated");
      await client.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify({ sub: actor.id, role: "authenticated" }),
      ]);
    } else if (actor.tipo === "anon") {
      await client.query("set local role anon");
      await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "anon" })]);
    } else {
      await client.query("set local role service_role");
      await client.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify({ role: "service_role" }),
      ]);
    }
    return await client.query(sqlText, args);
  } finally {
    await client.query("rollback");
    client.release();
  }
}

const user = (id: string): Actor => ({ tipo: "usuario", id });

beforeAll(async () => {
  seedGov();
  await pool.query("insert into auth.users(id, email) values ($1, $2)", [
    USERDANEIGHBOR,
    `${USERDANEIGHBOR}@invariant.test`,
  ]);
  await pool.query(
    "insert into organizations(id, slug, display_name, legal_name) values ($1, $2, 'Vizinha', 'Vizinha')",
    [ORGNEIGHBOR, `vizinha-${ORGNEIGHBOR}`],
  );
  await pool.query(
    "insert into user_organizations(organization_id, user_id, role, accepted_at) values ($1, $2, 'admin', now())",
    [ORGNEIGHBOR, USERDANEIGHBOR],
  );



  for (const [connection, owner] of [
    [CONNECTION_OF_OWNER, GOV_AGENT_A],
    [CONNECTION_OF_MANAGER, GOV_MANAGER],
  ] as const) {
    await pool.query(
      `insert into calendar_connections(id, organization_id, user_id, provider, account_email, status, last_sync_at)
       values ($1, $2, $3, 'google_calendar', $4, 'healthy', now())`,
      [connection, GOV_ORG, owner, `${connection}@invariant.test`],
    );
    await pool.query(
      `insert into calendar_connection_calendars(id, organization_id, connection_id, external_calendar_id, name, is_destination, counts_for_conflicts, access_role)
       values ($1, $2, $3, 'primary', 'Principal', true, true, 'owner')`,
      [randomUUID(), GOV_ORG, connection],
    );
    await pool.query(
      `insert into calendar_external_events(organization_id, connection_id, external_calendar_id, external_event_id, title, starts_at, ends_at)
       values ($1, $2, 'primary', $3, $4, $5, $6)`,
      [GOV_ORG, connection, `ev-${connection}`, TITULO_SIGILOSO, START, END],
    );
  }
});

afterAll(() => pool.end());

describe("the premise: the RLS of the connection hides Google from the owner of an attendant", () => {
  it("CONTROL: through direct joining, the owner reads 1 and the attendant reads 0", async () => {
    const args = [GOV_ORG, GOV_AGENT_A, ...WINDOW];
    expect((await as(user(GOV_AGENT_A), JOIN_DIRECT, args)).rowCount).toBe(1);
    expect((await as(user(GOV_AGENT_B), JOIN_DIRECT, args)).rowCount).toBe(0);
  });
});

describe("fn_agenda_ocupacao_google_do_dono", () => {
  it("owner, manager and attendant receive the SAME occupation", async () => {
    const args = [GOV_ORG, GOV_AGENT_A, ...WINDOW];
    const responses = await Promise.all(
      [GOV_AGENT_A, GOV_MANAGER, GOV_AGENT_B].map(async (id) =>
        (await as(user(id), OCCUPANCY, args)).rows.map((l) => [
          new Date(l.starts_at).toISOString(),
          new Date(l.ends_at).toISOString(),
          l.connection_status,
        ]),
      ),
    );
    expect(responses[0]).toEqual([[START, END, "healthy"]]);
    expect(responses[1]).toEqual(responses[0]);
    expect(responses[2], "o atendente não viu o Google do dono — a ocupação ainda depende de quem pergunta").toEqual(
      responses[0],
    );
  });

  it("the owner is a filter: asking for the manager's agenda does not bring up the owner's Google, and vice versa", async () => {
    const ofManager = await as(user(GOV_AGENT_B), OCCUPANCY, [GOV_ORG, GOV_MANAGER, ...WINDOW]);
    expect(ofManager.rowCount).toBe(1);
    const someone = await as(user(GOV_AGENT_B), OCCUPANCY, [GOV_ORG, randomUUID(), ...WINDOW]);
    expect(someone.rowCount, "usuário sem conexão recebeu ocupação de outra pessoa").toBe(0);
  });

  it("pulling over is not occupying: the window that ends at the start of the event does not bring it", async () => {
    const r = await as(user(GOV_AGENT_B), OCCUPANCY, [GOV_ORG, GOV_AGENT_A, WINDOW[0], START]);
    expect(r.rowCount).toBe(0);
  });

  it("whoever is from ANOTHER organization receives zero, even using the right p_org", async () => {
    const r = await as(user(USERDANEIGHBOR), OCCUPANCY, [GOV_ORG, GOV_AGENT_A, ...WINDOW]);
    expect(r.rowCount, "leitura cross-tenant: a função confiou no p_org do argumento").toBe(0);
  });

  it("anon does not execute", async () => {
    await expect(as({ tipo: "anon" }, OCCUPANCY, [GOV_ORG, GOV_AGENT_A, ...WINDOW])).rejects.toMatchObject({
      code: "42501",
    });
  });

  it("returns occupancy, never content: five columns, and the title does not appear", async () => {
    const r = await as(user(GOV_AGENT_B), OCCUPANCY, [GOV_ORG, GOV_AGENT_A, ...WINDOW]);
    expect(r.fields.map((f) => f.name)).toEqual(["starts_at", "ends_at", "transparency", "status", "connection_status"]);
    expect(JSON.stringify(r.rows)).not.toContain("Surgery");
  });

  it("service_role (the MCP tool, without JWT) continue reading", async () => {
    const r = await as({ tipo: "service_role" }, OCCUPANCY, [GOV_ORG, GOV_AGENT_A, ...WINDOW]);
    expect(r.rowCount).toBe(1);
  });
});

describe("fn_agenda_conexoes_google_do_dono", () => {
  it("CONTROL: the attendant does not read the owner's connection directly from the table", async () => {
    const r = await as(
      user(GOV_AGENT_B),
      "select status from public.calendar_connections where organization_id = $1 and user_id = $2",
      [GOV_ORG, GOV_AGENT_A],
    );
    expect(r.rowCount).toBe(0);
  });

  it("the attendant receives the connection status from the owner — and only status and last_sync_at", async () => {
    const r = await as(user(GOV_AGENT_B), CONNECTIONS, [GOV_ORG, GOV_AGENT_A]);
    expect(r.fields.map((f) => f.name)).toEqual(["status", "last_sync_at"]);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0].status).toBe("healthy");
    expect(r.rows[0].last_sync_at).not.toBeNull();
  });

  it("another organization receives zero; anon does not execute", async () => {
    expect((await as(user(USERDANEIGHBOR), CONNECTIONS, [GOV_ORG, GOV_AGENT_A])).rowCount).toBe(0);
    await expect(as({ tipo: "anon" }, CONNECTIONS, [GOV_ORG, GOV_AGENT_A])).rejects.toMatchObject({ code: "42501" });
  });
});
