import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const pool = new pg.Pool({
  connectionString:
    process.env.TEST_DATABASE_URL ??
    `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
});

const org = randomUUID();
const manager = randomUUID();
const contact = randomUUID();


const TITULO_OF_CREATION = "  Avaliação inicial — texto livre  ";
const TITULO_NEW = "Consulta de retorno";

async function withUser<T>(user: string, run: (db: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("set local role authenticated");
    await client.query("select set_config('request.jwt.claims',$1,true)", [
      JSON.stringify({ sub: user, role: "authenticated", aal: "aal1" }),
    ]);
    return await run(client);
  } finally {
    await client.query("rollback");
    client.release();
  }
}


async function commitment(titulo = TITULO_OF_CREATION): Promise<string> {
  const id = randomUUID();
  const start = new Date(Date.now() + 3 * 3_600_000);
  await pool.query(
    "insert into calendar_appointments(id,organization_id,contact_id,owner_user_id,title,starts_at,ends_at,status,time_zone) values($1,$2,$3,$4,$5,$6,$7,'confirmed','America/Sao_Paulo')",
    [id, org, contact, manager, titulo, start, new Date(start.getTime() + 3_600_000)],
  );
  return id;
}

beforeAll(async () => {
  await pool.query(
    "insert into organizations(id,slug,legal_name,display_name) values($1::uuid,$1::text,'Título do compromisso','Título do compromisso')",
    [org],
  );
  await pool.query("insert into auth.users(id,email) values($1,$2)", [
    manager,
    `${manager}@invariant.test`,
  ]);
  await pool.query(
    "insert into user_organizations(organization_id,user_id,role,accepted_at) values($1,$2,'manager',now())",
    [org, manager],
  );
  await pool.query("insert into contacts(id,organization_id,display_name) values($1,$2,'Fictício')", [
    contact,
    org,
  ]);
});
afterAll(() => pool.end());

describe("The appointment title is editable by Transition RPC (#3776)", () => {
  it("round trip: creates with free text, changes, and the bank returns the NEW title", async () => {
    const id = await commitment();
    const before = await pool.query("select title, revision, google_local_revision from calendar_appointments where id=$1", [id]);

    expect(before.rows[0].title).toBe(TITULO_OF_CREATION);

    const after = await withUser(manager, async (db) => {
      const r = (await db.query("select fn_appointment_change($1,$2,$3,$4) r", [org, id, 1, { title: TITULO_NEW }])).rows[0].r;
      const read = await db.query("select title from calendar_appointments where id=$1", [id]);
      return { r, lido: read.rows[0].title };
    });


    expect(after.r.title).toBe(TITULO_NEW);
    expect(after.lido).toBe(TITULO_NEW);

    expect(Number(after.r.revision)).toBe(1);


    expect(Number(after.r.google_local_revision)).toBeGreaterThan(Number(before.rows[0].google_local_revision));
  });

  it("`title` with spaces at the ends is trimmed — the grid does not draw the vent", async () => {
    const id = await commitment();
    const r = await withUser(
      manager,
      async (db) => (await db.query("select fn_appointment_change($1,$2,1,$3) r", [org, id, { title: "   Retorno   " }])).rows[0].r,
    );
    expect(r.title).toBe("Follow-up");
  });

  it("patch WITHOUT `title` preserves title — absent is not empty", async () => {
    const id = await commitment("Título que ninguém tocou");
    const r = await withUser(
      manager,
      async (db) => (await db.query("select fn_appointment_change($1,$2,1,$3) r", [org, id, { notes: "anotação interna" }])).rows[0].r,
    );
    expect(r.title).toBe("Título que ninguém tocou");
    expect(r.notes).toBe("anotação interna");
  });

  it("empty title is APPOINTED REFUSE, and the previous title remains recorded", async () => {
    const id = await commitment("Título original");
    for (const empty of ["", "   ", null]) {
      await expect(
        withUser(manager, async (db) => {
          await db.query("select fn_appointment_change($1,$2,1,$3)", [org, id, { title: empty }]);
        }),
      ).rejects.toMatchObject({ code: "22023", message: expect.stringContaining("appointment_title_empty") });
    }
    const read = await pool.query("select title from calendar_appointments where id=$1", [id]);
    expect(read.rows[0].title).toBe("Título original");
  });

  it("CAS intact: title patch with old `revision` is PT409, and nothing changes", async () => {
    const id = await commitment("Título sob CAS");
    await expect(
      withUser(manager, async (db) => {
        await db.query("select fn_appointment_change($1,$2,7,$3)", [org, id, { title: "Não deve entrar" }]);
      }),
    ).rejects.toMatchObject({ code: "PT409" });
    const read = await pool.query("select title from calendar_appointments where id=$1", [id]);
    expect(read.rows[0].title).toBe("Título sob CAS");
  });
});
