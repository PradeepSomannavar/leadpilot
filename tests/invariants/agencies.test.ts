import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeEach, afterEach, describe, expect, it } from "vitest";
const pool = new pg.Pool({
  connectionString:
    process.env.AGENCIA_TEST_DB_URL ??
    `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 3,
});
let db: pg.PoolClient;
let persistido = false;
let actor: string, session: string, agency: string, customer: string, other: string;
beforeEach(async () => {
  persistido = false;
  db = await pool.connect();
  await db.query("begin");
  [actor, session, agency, customer, other] = Array.from({ length: 5 }, () => randomUUID()) as [
    string,
    string,
    string,
    string,
    string,
  ];

  await db.query(
    "insert into platform_config(chave,valor) values('MODULO_AGENCIAS','ligado') on conflict (chave) do update set valor='ligado'",
  );
  await db.query("insert into auth.users(id,email) values($1,$2)", [
    actor,
    `qa-${actor}@invariant.test`,
  ]);
  await db.query("insert into auth.sessions(id,user_id,aal) values($1,$2,'aal1')", [session, actor]);
  for (const id of [agency, customer, other])
    await db.query(
      "insert into organizations(id,slug,display_name,legal_name,status) values($1,$2,'Agencia QA','Agencia QA','active')",
      [id, `qa-${id}`],
    );
  await db.query(
    "insert into user_organizations(organization_id,user_id,role,accepted_at) values($1,$2,'admin',now())",
    [agency, actor],
  );
  await db.query(
    "insert into agencia_configuracoes(organization_id,habilitada,limite_clientes) values($1,true,2)",
    [agency],
  );
  await db.query("insert into agencia_clientes(organization_id,agencia_id) values($1,$2)", [
    customer,
    agency,
  ]);
  await db.query(
    "insert into contacts(organization_id,name) values($1,'Cliente autorizado'),($2,'Cliente alheio')",
    [customer, other],
  );
  await db.query("select set_config('request.jwt.claims',$1,true)", [
    JSON.stringify({ sub: actor, session_id: session, aal: "aal1" }),
  ]);
});
afterEach(async () => {
  try {
    await db.query("rollback");
    if (persistido) {
      await db.query("begin");
      const created = (
        await db.query(
          "delete from agencia_criacoes where organization_id=$1 returning cliente_id",
          [agency],
        )
      ).rows.map((r: { cliente_id: string }) => r.cliente_id);
      await db.query("delete from agencia_sessoes where agencia_id=$1", [agency]);
      await db.query("delete from agencia_clientes where agencia_id=$1", [agency]);
      await db.query("delete from organizations where id=any($1::uuid[])", [
        [agency, customer, other, ...created],
      ]);
      await db.query("delete from auth.sessions where user_id=$1", [actor]);
      await db.query("delete from auth.users where id=$1", [actor]);
      await db.query("delete from platform_config where chave='MODULO_AGENCIAS'");
      await db.query("commit");
    }
  } finally {
    await db.query("rollback");
    db.release();
  }
});
afterAll(async () => {
  await pool.end();
});
async function open() {
  await db.query("set local role authenticated");
  await db.query("select fn_agencia_abrir_cliente($1,$2)", [agency, customer]);
}
async function denied(sql: string, args: unknown[]) {
  await db.query("savepoint tentativa");
  await expect(db.query(sql, args)).rejects.toMatchObject({ code: "42501" });
  await db.query("rollback to savepoint tentativa");
}
describe("branches: real authorization at the bank", () => {
  it("edits open customer data and does not change other organization", async () => {
    await open();
    expect(
      (
        await db.query(
          "update contacts set name='Editado pela agência' where organization_id=$1 returning id",
          [customer],
        )
      ).rowCount,
    ).toBe(1);
    expect(
      (
        await db.query(
          "update contacts set name='Alteração indevida' where organization_id=$1 returning id",
          [other],
        )
      ).rowCount,
    ).toBe(0);
  });
  it("sessions and creation receipts are not readable by authenticated session, nor by the agency itself", async () => {
    await open();

    await denied("select count(*) from agencia_sessoes where agencia_id=$1", [agency]);
    await denied("select count(*) from agencia_criacoes where organization_id=$1", [agency]);
    await db.query("reset role");

    expect(
      (await db.query("select count(*)::int n from agencia_sessoes where agencia_id=$1", [agency]))
        .rows[0].n,
    ).toBe(1);
  });
  it("expired delegated session loses reading even with the agency enabled", async () => {
    await open();
    await db.query("reset role");
    await db.query(
      "update agencia_sessoes set expires_at=now()-interval '1 second' where agencia_id=$1 and actor_user_id=$2",
      [agency, actor],
    );
    await db.query("set local role authenticated");
    expect((await db.query("select fn_support_context() c")).rows[0].c.status).toBe("expired");
    expect(
      (await db.query("select count(*)::int n from contacts where organization_id=$1", [customer]))
        .rows[0].n,
    ).toBe(0);
  });

  it("Expired Auth session cannot create client even with JWT not yet expired", async () => {
    await db.query("update auth.sessions set not_after=now()-interval '1 second' where id=$1", [
      session,
    ]);
    await db.query("set local role authenticated");
    await denied("select fn_agencia_criar_cliente($1,$2,$3,$4)", [
      agency,
      randomUUID(),
      "Cliente recusado",
      `qa-${randomUUID()}`,
    ]);
  });
  it("client does not read agency or sister organization without direct link", async () => {
    const person = randomUUID();
    await db.query("insert into auth.users(id,email) values($1,$2)", [
      person,
      `qa-${person}@invariant.test`,
    ]);
    await db.query(
      "insert into user_organizations(organization_id,user_id,role,accepted_at) values($1,$2,'admin',now())",
      [customer, person],
    );
    await db.query("select set_config('request.jwt.claims',$1,true)", [
      JSON.stringify({ sub: person, aal: "aal1" }),
    ]);
    await db.query("set local role authenticated");
    expect(
      (
        await db.query("select count(*)::int n from organizations where id=any($1::uuid[])", [
          [agency, other],
        ])
      ).rows[0].n,
    ).toBe(0);
    expect((await db.query("select count(*)::int n from agencia_clientes")).rows[0].n).toBe(0);
  });

  it("callback loses authorization after revocation and termination", async () => {
    await open();
    await db.query("reset role");
    const allowed = async () =>
      (
        await db.query("select fn_support_callback_write_allowed($1,$2,$3) ok", [
          customer,
          actor,
          session,
        ])
      ).rows[0].ok;
    expect(await allowed()).toBe(true);
    await db.query("update agencia_configuracoes set habilitada=false where organization_id=$1", [
      agency,
    ]);
    expect(await allowed()).toBe(false);
    await db.query("select fn_agencia_encerrar_sessao()");
    expect(await allowed()).toBe(false);
  });
  it("callback uses direct admin link after exit, without reusing agency authority", async () => {
    await db.query(
      "insert into user_organizations(organization_id,user_id,role,accepted_at) values($1,$2,'admin',now())",
      [customer, actor],
    );
    await open();
    await db.query("reset role");
    await db.query("select fn_agencia_encerrar_sessao()");
    await db.query("update agencia_configuracoes set habilitada=false where organization_id=$1", [
      agency,
    ]);
    expect(
      (
        await db.query("select fn_support_callback_write_allowed($1,$2,$3) ok", [
          customer,
          actor,
          session,
        ])
      ).rows[0].ok,
    ).toBe(true);
  });

  it("two simultaneous creations compete for the last spot without exceeding the quota", async () => {
    await db.query(
      "update agencia_configuracoes set clientes_inclusos=true where organization_id=$1",
      [agency],
    );

    await db.query("commit");
    persistido = true;
    let ready = 0;
    let release!: () => void;
    const barrier = new Promise<void>((resolves) => {
      release = resolves;
    });
    async function create() {
      const connection = await pool.connect();
      try {
        await connection.query("begin");
        await connection.query("select set_config('request.jwt.claims',$1,true)", [
          JSON.stringify({ sub: actor, session_id: session, aal: "aal1" }),
        ]);
        await connection.query("set local role authenticated");
        if (++ready === 2) release();
        await barrier;
        const result = await connection.query("select fn_agencia_criar_cliente($1,$2,$3,$4) r", [
          agency,
          randomUUID(),
          "Cliente concorrente",
          `qa-${randomUUID()}`,
        ]);
        await connection.query("commit");
        return result.rows[0].r;
      } catch (error) {
        await connection.query("rollback");
        throw error;
      } finally {
        connection.release();
      }
    }
    const results = await Promise.allSettled([create(), create()]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejeitado = results.find((r) => r.status === "rejected");
    expect(rejeitado?.status === "rejected" && rejeitado.reason).toMatchObject({
      code: "23514",
      message: "agencia_limite_atingido",
    });
    expect(
      (
        await db.query("select count(*)::int n from agencia_clientes where agencia_id=$1", [
          agency,
        ])
      ).rows[0].n,
    ).toBe(2);
  });

  it("includes client in authorized agreement, preserves actor and repeats creation without duplication", async () => {
    await db.query(
      "update agencia_configuracoes set clientes_inclusos=true where organization_id=$1",
      [agency],
    );
    const key = randomUUID();
    await db.query("set local role authenticated");
    const args = [agency, key, "Cliente criado", `qa-${randomUUID()}`];
    const first = (await db.query("select fn_agencia_criar_cliente($1,$2,$3,$4) r", args))
      .rows[0].r;
    const repeated = (await db.query("select fn_agencia_criar_cliente($1,$2,$3,$4) r", args))
      .rows[0].r;
    expect(first.created).toBe(true);
    expect(repeated).toEqual({ id: first.id, created: false });
    await db.query("reset role");
    expect(
      (await db.query("select created_by from organizations where id=$1", [first.id])).rows[0]
        .created_by,
    ).toBe(actor);
    expect(
      (
        await db.query(
          "select count(*)::int n from cobranca_assinaturas where organization_id=$1",
          [first.id],
        )
      ).rows[0].n,
    ).toBe(0);
  });
  it("customer suspended account in quota; reduce limit does not delete data", async () => {
    await db.query("update organizations set status='suspended' where id=$1", [customer]);
    await db.query("update agencia_configuracoes set limite_clientes=0 where organization_id=$1", [
      agency,
    ]);
    await db.query("savepoint tentativa");
    await expect(
      db.query("insert into agencia_clientes(organization_id,agencia_id) values($1,$2)", [
        other,
        agency,
      ]),
    ).rejects.toMatchObject({ code: "23514", message: "agencia_limite_atingido" });
    await db.query("rollback to savepoint tentativa");
    expect(
      (await db.query("select count(*)::int n from organizations where id=$1", [customer])).rows[0]
        .n,
    ).toBe(1);
  });
  it("refuses additional hierarchy and exclusion from agency with clients", async () => {
    await db.query("savepoint tentativa");
    await expect(
      db.query(
        "insert into agencia_configuracoes(organization_id,habilitada,limite_clientes) values($1,true,2)",
        [customer],
      ),
    ).rejects.toMatchObject({ code: "23514" });
    await db.query("rollback to savepoint tentativa");
    await expect(
      db.query("delete from organizations where id=$1", [agency]),
    ).rejects.toMatchObject({ code: "23503" });
    await db.query("rollback to savepoint tentativa");
  });
  it("agency does not change the authorization itself or its limit via PostgREST", async () => {
    await db.query("set local role authenticated");
    await denied(
      "update agencia_configuracoes set limite_clientes=10000 where organization_id=$1",
      [agency],
    );
    await denied("insert into agencia_clientes(organization_id,agencia_id) values($1,$2)", [
      other,
      agency,
    ]);
  });

  it("open a client without membership or global administration and isolate other people’s data", async () => {
    await open();
    const r = await db.query(
      "select fn_user_role_in_org($1) papel, fn_is_platform_admin() global, fn_support_context() contexto",
      [customer],
    );
    expect(r.rows[0].papel).toBe("admin");
    expect(r.rows[0].global).toBe(false);
    expect(r.rows[0].contexto.agency_id).toBe(agency);
    expect(
      (await db.query("select count(*)::int n from contacts where organization_id=$1", [other]))
        .rows[0].n,
    ).toBe(0);
    expect(
      (await db.query("select count(*)::int n from contacts where organization_id=$1", [customer]))
        .rows[0].n,
    ).toBe(1);
    await db.query("reset role");
    expect(
      (
        await db.query(
          "select count(*)::int n from user_organizations where organization_id=$1 and user_id=$2",
          [customer, actor],
        )
      ).rows[0].n,
    ).toBe(0);
  });
  it("refuses someone else's client even though they know their UUID", async () => {
    await db.query("set local role authenticated");
    await denied("select fn_agencia_abrir_cliente($1,$2)", [agency, other]);
  });
  it.each(["desabilitada", "papel", "suspensa", "vinculo"])("revokes open session: %s", async (reason) => {
    await open();
    await db.query("reset role");
    if (reason === "desabilitada")
      await db.query("update agencia_configuracoes set habilitada=false where organization_id=$1", [
        agency,
      ]);
    if (reason === "papel") {
      await db.query("select set_config('request.jwt.claims','{}',true)");
      await db.query(
        "update user_organizations set role='agent' where organization_id=$1 and user_id=$2",
        [agency, actor],
      );
      await db.query("select set_config('request.jwt.claims',$1,true)", [
        JSON.stringify({ sub: actor, session_id: session, aal: "aal1" }),
      ]);
    }
    if (reason === "suspensa")
      await db.query("update organizations set status='suspended' where id=$1", [agency]);

    if (reason === "vinculo")
      await db.query("delete from agencia_clientes where organization_id=$1", [customer]);
    await db.query("set local role authenticated");
    expect((await db.query("select fn_support_context() c")).rows[0].c.status).toBe("revoked");
    expect(
      (await db.query("select count(*)::int n from contacts where organization_id=$1", [customer]))
        .rows[0].n,
    ).toBe(0);
    await db.query("select fn_agencia_encerrar_sessao()");
    expect((await db.query("select fn_support_context() c")).rows[0].c).toBeNull();
  });
  it("blocks turning delegation into permanent membership", async () => {
    await open();
    await denied(
      "insert into user_organizations(organization_id,user_id,role,accepted_at) values($1,$2,'admin',now())",
      [customer, actor],
    );
  });
  it("Ordinary agency user does not receive delegation", async () => {
    await db.query(
      "update user_organizations set role='agent' where organization_id=$1 and user_id=$2",
      [agency, actor],
    );
    await db.query("set local role authenticated");
    await denied("select fn_agencia_abrir_cliente($1,$2)", [agency, customer]);
  });
  it("preserves legitimate direct link after terminating revoked delegation", async () => {
    await db.query(
      "insert into user_organizations(organization_id,user_id,role,accepted_at) values($1,$2,'viewer',now())",
      [customer, actor],
    );
    await open();
    await db.query("reset role");
    await db.query("update agencia_configuracoes set habilitada=false where organization_id=$1", [
      agency,
    ]);
    await db.query("set local role authenticated");
    await db.query("select fn_agencia_encerrar_sessao()");
    expect((await db.query("select fn_user_role_in_org($1) papel", [customer])).rows[0].papel).toBe(
      "viewer",
    );
  });

  async function turnModule() {
    await db.query("reset role");
    await db.query("delete from platform_config where chave='MODULO_AGENCIAS'");
    await db.query("set local role authenticated");
  }
  it("module turned off: the open session disappears immediately and the agency does not read the client", async () => {
    await open();
    expect(
      (await db.query("select count(*)::int n from contacts where organization_id=$1", [customer]))
        .rows[0].n,
    ).toBe(1);
    await turnModule();
    expect((await db.query("select fn_support_context() c")).rows[0].c).toBeNull();
    expect((await db.query("select fn_user_role_in_org($1) papel", [customer])).rows[0].papel).toBeNull();
    expect(
      (await db.query("select count(*)::int n from contacts where organization_id=$1", [customer]))
        .rows[0].n,
    ).toBe(0);
    await db.query("reset role");
    expect(
      (await db.query("select fn_support_callback_write_allowed($1,$2,$3) ok", [customer, actor, session]))
        .rows[0].ok,
    ).toBe(false);
  });
  it("module off: does not open or create client", async () => {
    await turnModule();
    await denied("select fn_agencia_abrir_cliente($1,$2)", [agency, customer]);
    await denied("select fn_agencia_criar_cliente($1,$2,$3,$4)", [
      agency,
      randomUUID(),
      "Cliente recusado",
      `qa-${randomUUID()}`,
    ]);
  });
  it("module off: no agency policy returns a line, nor the value that is not 'on'", async () => {
    await db.query("set local role authenticated");
    expect((await db.query("select count(*)::int n from agencia_configuracoes")).rows[0].n).toBe(1);
    expect((await db.query("select count(*)::int n from agencia_clientes")).rows[0].n).toBe(1);
    await db.query("reset role");
    await db.query("update platform_config set valor='desligado' where chave='MODULO_AGENCIAS'");
    await db.query("set local role authenticated");
    expect((await db.query("select count(*)::int n from agencia_configuracoes")).rows[0].n).toBe(0);
    expect((await db.query("select count(*)::int n from agencia_clientes")).rows[0].n).toBe(0);
    expect((await db.query("select fn_agencia_pode_gerir($1) ok", [agency])).rows[0].ok).toBe(false);
  });
  it("module off: global creation refuses agency enablement", async () => {
    await turnModule();
    await db.query("reset role");
    await db.query("savepoint tentativa");
    await expect(
      db.query("select fn_create_tenant_with_owner($1,$2,$3::jsonb,$4)", [
        actor,
        randomUUID(),
        JSON.stringify({ display_name: "X", slug: `qa-${randomUUID()}`, owner_email: "x@invariant.test", agencia: { habilitada: true, limite_clientes: 1 } }),
        "00",
      ]),
    ).rejects.toMatchObject({ code: "22023", message: "agencias_desligado" });
    await db.query("rollback to savepoint tentativa");
  });
});
