import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";

import { getAction } from "@/lib/automation/actions";
import "@/lib/automation/actions/register-all";
import type { ActionCtx } from "@/lib/automation/types";
import type { EventRow } from "@/lib/event-log/dispatcher";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 6,
});
afterAll(() => pool.end());

type Result = { data: unknown; error: { message: string; code?: string } | null };

const FUNCTIONS: Record<string, "p_lead" | "p_contato"> = {
  fn_lead_adicionar_etiquetas: "p_lead",
  fn_contato_adicionar_etiquetas: "p_contato",
  fn_lead_remover_etiquetas: "p_lead",
  fn_contato_remover_etiquetas: "p_contato",
};


function adminOfTransaction(client: pg.PoolClient): ActionCtx["admin"] {
  return {
    rpc: async (name: string, params: Record<string, unknown>): Promise<Result> => {
      try {
        const keyOfId = FUNCTIONS[name];
        if (keyOfId) {
          const r = await client.query(
            `select public.${name}($1::uuid, $2::uuid, $3::text[]) as resposta;`,
            [params.p_org, params[keyOfId], params.p_etiquetas],
          );
          return { data: r.rows[0].resposta, error: null };
        }
        if (name === "emit_event") {
          await client.query(
            `select public.emit_event($1::text, $2::text, $3::uuid, $4::jsonb, $5::jsonb, $6::uuid);`,
            [
              params.p_event_type,
              params.p_entity_kind,
              params.p_entity_id,
              JSON.stringify(params.p_payload ?? {}),
              JSON.stringify(params.p_metadata ?? {}),
              params.p_organization_id,
            ],
          );
          return { data: null, error: null };
        }
        throw new Error(`dublê: rpc desconhecida ${name}`);
      } catch (err) {
        return { data: null, error: { message: (err as Error).message } };
      }
    },
  } as unknown as ActionCtx["admin"];
}

async function fixture(labelsOfDeal: string[] = [], labelsOfContact: string[] = []) {
  const org = randomUUID();
  const pipeline = randomUUID();
  const stage = randomUUID();
  const lead = randomUUID();
  const contact = randomUUID();
  await pool.query(
    "insert into organizations(id,slug,legal_name,display_name) values($1::uuid,$1::text,'RemoveTag','RemoveTag')",
    [org],
  );
  await pool.query(
    "insert into crm_pipelines(id,organization_id,name,slug) values($1::uuid,$2,'Funil',$1::text)",
    [pipeline, org],
  );
  await pool.query(
    "insert into crm_stages(id,organization_id,pipeline_id,name,slug,position) values($1,$2,$3,'Entrada','entrada',1)",
    [stage, org, pipeline],
  );
  await pool.query(
    "insert into contacts(id,organization_id,display_name,tags) values($1,$2,'Contato',$3)",
    [contact, org, labelsOfContact],
  );
  await pool.query(
    "insert into crm_leads(id,organization_id,pipeline_id,stage_id,title,contact_id,tags) values($1,$2,$3,$4,'Negócio',$5,$6)",
    [lead, org, pipeline, stage, contact, labelsOfDeal],
  );
  return { org, lead, contato: contact };
}

function eventOfRule(org: string, client: pg.PoolClient, context: Record<string, unknown>): ActionCtx {
  const rule = randomUUID();
  return {
    admin: adminOfTransaction(client),
    organizationId: org,
    ruleId: rule,
    ruleName: rule,
    event: { id: randomUUID() } as unknown as EventRow,
    requestId: `rule:${rule}`,
    context: context,
  } as ActionCtx;
}

const tagsOfDeal = async (id: string) =>
  (await pool.query("select tags from crm_leads where id=$1", [id])).rows[0].tags as string[];
const tagsOfContact = async (id: string) =>
  (await pool.query("select tags from contacts where id=$1", [id])).rows[0].tags as string[];

async function waitingLock(observer: pg.PoolClient, pid: number) {
  await expect
    .poll(
      async () => {
        const r = (
          await observer.query("select wait_event_type from pg_stat_activity where pid=$1", [pid])
        ).rows[0];
        return r?.wait_event_type === "Lock";
      },
      { timeout: 5000, interval: 20 },
    )
    .toBe(true);
}


async function race(
  first: (c: pg.PoolClient) => Promise<unknown>,
  second: (c: pg.PoolClient) => Promise<unknown>,
) {
  const a = await pool.connect();
  const b = await pool.connect();
  const observer = await pool.connect();
  const bpid = (await b.query("select pg_backend_pid() pid")).rows[0].pid;
  try {
    await a.query("begin; set local statement_timeout='10s'");
    await b.query("begin; set local statement_timeout='10s'");
    await first(a);
    const pendingB = second(b);
    await waitingLock(observer, bpid);
    await a.query("commit");
    const resultB = await pendingB;
    await b.query("commit");
    return resultB;
  } finally {
    await a.query("rollback").catch(() => undefined);
    await b.query("rollback").catch(() => undefined);
    a.release();
    b.release();
    observer.release();
  }
}

describe("remove_tag competitor", () => {
  it("⭐ business: taking out and putting in at the same time — the taken doesn't come back and the post doesn't disappear", async () => {
    const f = await fixture(["vip", "quente"]);
    const photo = () => ({ lead: { id: f.lead, contact_id: f.contato, tags: ["vip", "quente"] } });

    await race(
      (c) => getAction("remove_tag")!.execute(eventOfRule(f.org, c, photo()), { tags: ["vip"] }),
      (c) => getAction("add_tag")!.execute(eventOfRule(f.org, c, photo()), { tags: ["novo"] }),
    );

    expect(await tagsOfDeal(f.lead)).toEqual(["quente", "novo"]);
  });

  it("⭐ business: two events get DIFFERENT tags — both come out", async () => {
    const f = await fixture(["vip", "quente", "cliente"]);
    const photo = () => ({ lead: { id: f.lead, contact_id: f.contato, tags: ["vip", "quente", "cliente"] } });

    const resultB = await race(
      (c) => getAction("remove_tag")!.execute(eventOfRule(f.org, c, photo()), { tags: ["vip"] }),
      (c) => getAction("remove_tag")!.execute(eventOfRule(f.org, c, photo()), { tags: ["quente"] }),
    );

    expect(await tagsOfDeal(f.lead)).toEqual(["cliente"]);
    expect(resultB).toMatchObject({ status: "success", detail: { removed: ["quente"] } });
  });

  it("⭐ contact: two events take DIFFERENT labels — both come out", async () => {
    const f = await fixture([], ["vip", "quente", "cliente"]);
    const photo = () => ({ contact: { id: f.contato, tags: ["vip", "quente", "cliente"] } });

    const resultB = await race(
      (c) => getAction("remove_tag")!.execute(eventOfRule(f.org, c, photo()), { tags: ["vip"] }),
      (c) => getAction("remove_tag")!.execute(eventOfRule(f.org, c, photo()), { tags: ["quente"] }),
    );

    expect(await tagsOfContact(f.contato)).toEqual(["cliente"]);
    expect(resultB).toMatchObject({ status: "success", detail: { removed: ["quente"] } });
  });
});

describe("long label on contact", () => {
  const long = "etiqueta de campanha com quarenta e cinco car";

  it.each([
    ["cortada em 40", long.slice(0, 40)],
    ["inteira", long],
  ])("45 character rule strips engraved label %s", async (caseValue, recorded) => {
    const f = await fixture([], [recorded, "fica"]);
    const c = await pool.connect();
    try {
      const r = await getAction("remove_tag")!.execute(
        eventOfRule(f.org, c, { contact: { id: f.contato } }),
        { tags: [long] },
      );
      expect(r).toMatchObject({ status: "success", detail: { removed: [recorded] } });
    } finally {
      c.release();
    }
    expect(await tagsOfContact(f.contato)).toEqual(["fica"]);
  });
});

describe("the removal function", () => {
  it("matches by the canonical key and preserves the order of those that remain", async () => {
    const f = await fixture(["A", " VIP ", "b", "vip"]);
    const r = await pool.query("select public.fn_lead_remover_etiquetas($1::uuid,$2::uuid,$3::text[]) as r", [
      f.org,
      f.lead,
      ["Vip", null, "  "],
    ]);
    expect(r.rows[0].r).toEqual({ tags: ["A", "b"], removidas: [" VIP ", "vip"] });
    expect(await tagsOfDeal(f.lead)).toEqual(["A", "b"]);
  });

  it("request with only empties refuses (22023), without touching the line", async () => {
    const f = await fixture(["vip"]);
    await expect(
      pool.query("select public.fn_lead_remover_etiquetas($1::uuid,$2::uuid,$3::text[])", [f.org, f.lead, [" "]]),
    ).rejects.toMatchObject({ code: "22023" });
    expect(await tagsOfDeal(f.lead)).toEqual(["vip"]);
  });

  it("neither anon nor authenticated execute — only service_role", async () => {
    const f = await fixture(["vip"], ["vip"]);
    for (const [fn, id] of [
      ["fn_lead_remover_etiquetas", f.lead],
      ["fn_contato_remover_etiquetas", f.contato],
    ] as const) {
      for (const role of ["anon", "authenticated"]) {
        const c = await pool.connect();
        try {
          await c.query("begin");
          await c.query(`set local role ${role}`);
          await expect(
            c.query(`select public.${fn}($1::uuid,$2::uuid,$3::text[])`, [f.org, id, ["vip"]]),
          ).rejects.toMatchObject({ code: "42501" });
        } finally {
          await c.query("rollback");
          c.release();
        }
      }
    }
    expect(await tagsOfDeal(f.lead)).toEqual(["vip"]);
    expect(await tagsOfContact(f.contato)).toEqual(["vip"]);
  });

  it("row from ANOTHER organization returns null and is not touched", async () => {
    const owner = await fixture(["intacto"], ["intacto"]);
    const other = await fixture();
    const lead = await pool.query("select public.fn_lead_remover_etiquetas($1::uuid,$2::uuid,$3::text[]) as r", [
      other.org,
      owner.lead,
      ["intacto"],
    ]);
    const contact = await pool.query(
      "select public.fn_contato_remover_etiquetas($1::uuid,$2::uuid,$3::text[]) as r",
      [other.org, owner.contato, ["intacto"]],
    );
    expect(lead.rows[0].r).toBeNull();
    expect(contact.rows[0].r).toBeNull();
    expect(await tagsOfDeal(owner.lead)).toEqual(["intacto"]);
    expect(await tagsOfContact(owner.contato)).toEqual(["intacto"]);
  });
});
