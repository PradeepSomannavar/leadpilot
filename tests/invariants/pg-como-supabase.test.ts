import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { pgComoSupabase } from "../pg-como-supabase";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});
const db = pgComoSupabase(pool);

const ORG = "ada57e00-0000-4000-8000-000000000001";

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'org-adaptador', 'Adaptador LTDA', 'Adaptador') on conflict (id) do nothing`,
    [ORG],
  );


  await pool.query(
    `insert into crm_pipelines (organization_id, name, slug, is_default, position) values
       ($1, 'Zulu',  'zulu',  false, 10),
       ($1, 'Alfa',  'alfa',  false, 30),
       ($1, 'Bravo', 'bravo', false, 20)
     on conflict do nothing`,
    [ORG],
  );
});

afterAll(async () => {
  await pool.query("delete from organizations where id = $1", [ORG]);
  await pool.end();
});

describe("the adapter FILTERS", () => {
  it("`.eq` actually restricts it — without it, every test that uses it measures the entire table", async () => {
    const { data: date, error } = await db
      .from("crm_pipelines")
      .select("name")
      .eq("organization_id", ORG)
      .eq("slug", "bravo")
      .maybeSingle();

    expect(error).toBeNull();


    expect((date as { name: string } | null)?.name).toBe("Bravo");
  });

  it("filter that doesn't match returns `data: null` WITHOUT error — 'I didn't find it' ≠ 'failed'", async () => {
    const { data: date, error } = await db
      .from("crm_pipelines")
      .select("name")
      .eq("organization_id", ORG)
      .eq("slug", "nao-existe-este")
      .maybeSingle();

    expect(error).toBeNull();
    expect(date).toBeNull();
  });
});

describe("the adapter COMPARES — `lt`/`gt`, not just equality", () => {
  it("`lt` filters by less than, and does not return the entire table", async () => {
    const { data: date } = await db
      .from("crm_pipelines")
      .select("name,position")
      .eq("organization_id", ORG)
      .eq("is_default", false)
      .lt("position", 25)
      .order("position", { ascending: true });
    const names = (date as Array<{ name: string }>).map((x) => x.name).sort();

    expect(names).toEqual(["Bravo", "Zulu"]);
  });

  it("`gt` is the mirror — and the two coexist with `eq` in the same consultation", async () => {
    const { data: date } = await db
      .from("crm_pipelines")
      .select("name")
      .eq("organization_id", ORG)
      .eq("is_default", false)
      .gt("position", 25);
    expect((date as Array<{ name: string }>).map((x) => x.name)).toEqual(["Alfa"]);
  });
});

describe("o adaptador ORDENA", () => {
  it("`.order(asc).limit(1)` returns the lowest value, not the first one that Postgres returns", async () => {


    const { data: date } = await db
      .from("crm_pipelines")
      .select("name,position")
      .eq("organization_id", ORG)
      .eq("is_default", false)
      .order("position", { ascending: true })
      .limit(1)
      .maybeSingle();

    expect((date as { name: string } | null)?.name).toBe("Zulu");
  });

  it("descendant inverts — option `ascending` is read, not decorative", async () => {
    const { data: date } = await db
      .from("crm_pipelines")
      .select("name")
      .eq("organization_id", ORG)
      .eq("is_default", false)
      .order("position", { ascending: false })
      .limit(1)
      .maybeSingle();

    expect((date as { name: string } | null)?.name).toBe("Alfa");
  });
});

describe("o adaptador distingue os desfechos que o PostgREST distingue", () => {
  it("`maybeSingle` with MORE THAN ONE line is an ERROR — swallowing the duplicate would hide incoherent data", async () => {
    const { data: date, error } = await db
      .from("crm_pipelines")
      .select("name")
      .eq("organization_id", ORG)
      .eq("is_default", false)
      .maybeSingle();

    expect(error, "3 funis não-default: tem de reclamar").not.toBeNull();
    expect(date).toBeNull();
  });

  it("`insert().select().single()` returns the created line", async () => {
    const { data: date, error } = await db
      .from("crm_pipelines")
      .insert({ organization_id: ORG, name: "Created", slug: "criado-pelo-adaptador", position: 99 })
      .select("id,name")
      .single();

    expect(error).toBeNull();
    expect((date as { id: string; name: string }).name).toBe("Created");
    expect((date as { id: string }).id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("`insert().select().maybeSingle()` also returns the line — the form that expiration uses", async () => {

    const { data: date, error } = await db
      .from("crm_pipelines")
      .insert({ organization_id: ORG, name: "Talvez", slug: "talvez-adaptador", position: 98 })
      .select("id,name")
      .maybeSingle();
    expect(error).toBeNull();
    expect((date as { name: string }).name).toBe("Talvez");
  });

  it("constraint violation becomes `{error}`, NEVER exception — the caller handles outcome, not catch", async () => {

    const { data: date, error } = await db
      .from("crm_pipelines")
      .insert({
        organization_id: "ada57e00-0000-4000-8000-0000000000ff",
        name: "Órfão",
        slug: "orfao",
        position: 1,
      })
      .select("id")
      .single();

    expect(date).toBeNull();
    expect(error?.message).toMatch(/foreign key|violates/i);
  });
});

describe("UPDATE — implemented later, and under pressure from the adapter itself", () => {
  it("updates only the filter lines", async () => {
    const { rows } = await pool.query<{ id: string }>(
      `insert into crm_pipelines (organization_id, name, slug, position)
       values ($1, 'Antes', 'alvo-do-update', 5) returning id`,
      [ORG],
    );
    const target = rows[0]!.id;
    const { error } = await db.from("crm_pipelines").update({ name: "Depois" }).eq("id", target);
    expect(error).toBeNull();

    const { rows: after } = await pool.query<{ name: string }>(
      "select name from crm_pipelines where id = $1",
      [target],
    );
    expect(after[0]!.name).toBe("Depois");


    const { rows: neighbor } = await pool.query<{ n: string }>(
      "select count(*) as n from crm_pipelines where organization_id = $1 and name = 'Depois'",
      [ORG],
    );
    expect(neighbor[0]!.n).toBe("1");
  });

  it("`.select().maybeSingle()` returns the UPDATED line, not the previous one", async () => {
    const { rows } = await pool.query<{ id: string }>(
      `insert into crm_pipelines (organization_id, name, slug, position)
       values ($1, 'Volta Antes', 'alvo-do-returning', 6) returning id`,
      [ORG],
    );
    const { data: date, error } = await db
      .from("crm_pipelines")
      .update({ name: "Volta Depois" })
      .eq("id", rows[0]!.id)
      .select("id,name")
      .maybeSingle();
    expect(error).toBeNull();
    expect((date as { name: string }).name).toBe("Volta Depois");
  });

  it("with `.select()`, direct await returns THE LINES — not null", async () => {
    const { rows } = await pool.query<{ id: string }>(
      `insert into crm_pipelines (organization_id, name, slug, position)
       values ($1, 'Trava', 'trava-otimista', 97) returning id`,
      [ORG],
    );
    const { data: date, error } = await db
      .from("crm_pipelines")
      .update({ name: "Travado" })
      .eq("id", rows[0]!.id)
      .eq("name", "Trava")
      .select("id");
    expect(error).toBeNull();
    expect(Array.isArray(date), "com select, o retorno é uma lista").toBe(true);
    expect((date as unknown[]).length, "uma linha afetada").toBe(1);



    const { data: empty } = await db
      .from("crm_pipelines")
      .update({ name: "Other" })
      .eq("id", rows[0]!.id)
      .eq("name", "Trava")
      .select("id");
    expect((empty as unknown[]).length, "a trava atuou: zero linhas").toBe(0);
  });

  it("WITHOUT `.select()`, `data: null` is still right — that's what PostgREST returns", async () => {
    const { data: date, error } = await db
      .from("crm_pipelines")
      .update({ name: "Sem retorno" })
      .eq("organization_id", ORG)
      .eq("slug", "trava-otimista");
    expect(error).toBeNull();
    expect(date).toBeNull();
  });

  it("filter that does not match returns `data: null` WITHOUT error", async () => {
    const { data: date, error } = await db
      .from("crm_pipelines")
      .update({ name: "No one" })
      .eq("id", "ada57e00-0000-4000-8000-0000000000fe")
      .select("id")
      .maybeSingle();
    expect(error).toBeNull();
    expect(date).toBeNull();
  });
});

describe("rpc — NAMED arguments, like PostgREST", () => {
  it("calls the function and returns the value", async () => {


    const r = await (db.rpc as unknown as (n: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>)(
      "emit_event",
      {
        p_event_type: "contact.updated",
        p_entity_kind: "contact",
        p_entity_id: "ada57e00-0000-4000-8000-0000000000fd",
        p_payload: { fields: ["email"] },
        p_metadata: { request_id: "req-adaptador" },
        p_organization_id: ORG,
      },
    );
    expect(r.error).toBeNull();
  });

  it("non-existent function becomes `{error}`, not exception", async () => {
    const r = await (db.rpc as unknown as (n: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>)(
      "fn_que_nao_existe_no_schema",
      {},
    );
    expect(r.error?.message).toMatch(/does not exist|não existe/i);
  });
});

describe("the adapter FILTERS BY SET — `in`", () => {
  it("`in` only brings those from the set, not the entire table", async () => {
    const { data: date } = await db
      .from("crm_pipelines")
      .select("name")
      .eq("organization_id", ORG)
      .in("name", ["Alfa", "Zulu"]);
    expect((date as Array<{ name: string }>).map((x) => x.name).sort()).toEqual(["Alfa", "Zulu"]);
  });

  it("empty set returns empty — and that IS the behavior, not the adapter giving up", async () => {
    const { data: date } = await db
      .from("crm_pipelines")
      .select("name")
      .eq("organization_id", ORG)
      .in("name", []);
    expect(date).toEqual([]);
  });

  it("`in` coexists with `eq` in the same consultation, without one canceling the other", async () => {
    const { data: date } = await db
      .from("crm_pipelines")
      .select("name")
      .eq("organization_id", ORG)
      .eq("is_default", false)
      .in("name", ["Alfa", "Zulu", "Bravo"]);
    expect((date as Array<{ name: string }>).map((x) => x.name).sort()).toEqual([
      "Alfa",
      "Bravo",
      "Zulu",
    ]);
  });
});

describe("what is NOT implemented explodes", () => {
  it("missing method throws instead of returning empty — silent empty is green test measuring nothing", () => {
    expect(() => db.from("crm_pipelines").delete()).toThrow(/não está implementado/);
    expect(() => db.from("crm_pipelines").select("id").neq("id", "x")).toThrow(/não está implementado/);
  });
});
