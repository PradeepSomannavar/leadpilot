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

/** O título LIVRE da criação, com acento e espaço — o que a tela digita. */
const TITULO_DA_CRIACAO = "  Avaliação inicial — texto livre  ";
const TITULO_NOVO = "Consulta de retorno";

async function comUsuario<T>(user: string, run: (db: pg.PoolClient) => Promise<T>): Promise<T> {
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

/** Um compromisso de hoje à frente: desfecho não entra, só o título. */
async function compromisso(titulo = TITULO_DA_CRIACAO): Promise<string> {
  const id = randomUUID();
  const inicio = new Date(Date.now() + 3 * 3_600_000);
  await pool.query(
    "insert into calendar_appointments(id,organization_id,contact_id,owner_user_id,title,starts_at,ends_at,status,time_zone) values($1,$2,$3,$4,$5,$6,$7,'confirmed','America/Sao_Paulo')",
    [id, org, contact, manager, titulo, inicio, new Date(inicio.getTime() + 3_600_000)],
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

describe("o título do compromisso é editável pela RPC de transição (#3776)", () => {
  it("ida e volta: cria com texto livre, altera, e o banco devolve o título NOVO", async () => {
    const id = await compromisso();
    const antes = await pool.query("select title, revision, google_local_revision from calendar_appointments where id=$1", [id]);
    // A criação não é o objeto deste teste, mas sem ela "alterar" não teria de onde partir.
    expect(antes.rows[0].title).toBe(TITULO_DA_CRIACAO);

    const depois = await comUsuario(manager, async (db) => {
      const r = (await db.query("select fn_appointment_change($1,$2,$3,$4) r", [org, id, 1, { title: TITULO_NOVO }])).rows[0].r;
      const lido = await db.query("select title from calendar_appointments where id=$1", [id]);
      return { r, lido: lido.rows[0].title };
    });

    // O retorno da RPC e a LINHA GRAVADA — as duas pontas, não só o `200`.
    expect(depois.r.title).toBe(TITULO_NOVO);
    expect(depois.lido).toBe(TITULO_NOVO);
    // Conteúdo não mexe no COMBINADO: a revisão que o CAS compara fica parada…
    expect(Number(depois.r.revision)).toBe(1);
    // …e a revisão que o Google compara ANDA, senão a edição local sumiria na
    // próxima sincronização.
    expect(Number(depois.r.google_local_revision)).toBeGreaterThan(Number(antes.rows[0].google_local_revision));
  });

  it("`title` com espaços nas pontas é aparado — a grade não desenha o respiro", async () => {
    const id = await compromisso();
    const r = await comUsuario(
      manager,
      async (db) => (await db.query("select fn_appointment_change($1,$2,1,$3) r", [org, id, { title: "   Retorno   " }])).rows[0].r,
    );
    expect(r.title).toBe("Follow-up");
  });

  it("patch SEM `title` preserva o título — ausente não é vazio", async () => {
    const id = await compromisso("Título que ninguém tocou");
    const r = await comUsuario(
      manager,
      async (db) => (await db.query("select fn_appointment_change($1,$2,1,$3) r", [org, id, { notes: "anotação interna" }])).rows[0].r,
    );
    expect(r.title).toBe("Título que ninguém tocou");
    expect(r.notes).toBe("anotação interna");
  });

  it("título vazio é RECUSA NOMEADA, e o título anterior continua gravado", async () => {
    const id = await compromisso("Título original");
    for (const vazio of ["", "   ", null]) {
      await expect(
        comUsuario(manager, async (db) => {
          await db.query("select fn_appointment_change($1,$2,1,$3)", [org, id, { title: vazio }]);
        }),
      ).rejects.toMatchObject({ code: "22023", message: expect.stringContaining("appointment_title_empty") });
    }
    const lido = await pool.query("select title from calendar_appointments where id=$1", [id]);
    expect(lido.rows[0].title).toBe("Título original");
  });

  it("CAS intacto: patch de título com `revision` velha é PT409, e nada muda", async () => {
    const id = await compromisso("Título sob CAS");
    await expect(
      comUsuario(manager, async (db) => {
        await db.query("select fn_appointment_change($1,$2,7,$3)", [org, id, { title: "Não deve entrar" }]);
      }),
    ).rejects.toMatchObject({ code: "PT409" });
    const lido = await pool.query("select title from calendar_appointments where id=$1", [id]);
    expect(lido.rows[0].title).toBe("Título sob CAS");
  });
});
