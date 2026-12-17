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

function adminOfTransaction(client: pg.PoolClient): ActionCtx["admin"] {
  const builder = (table: string) => {
    let columns = "*";
    let date: Record<string, unknown> = {};
    const filters: Array<{ col: string; val: unknown }> = [];
    const clause = () =>
      filters.length ? ` where ${filters.map((f, i) => `${f.col} = $${i + 1}`).join(" and ")}` : "";
    const values = () => filters.map((f) => f.val);

    const api = {
      select: (cols: string) => {
        columns = cols;
        return api;
      },
      update: (newValues: Record<string, unknown>) => {
        date = newValues;
        return api;
      },
      eq: (col: string, val: unknown) => {
        filters.push({ col, val });
        return api;
      },
      maybeSingle: async (): Promise<Result> => {
        const r = await client.query(
          `select ${columns} from public.${table}${clause()}`,
          values(),
        );
        return { data: r.rows[0] ?? null, error: null };
      },

      then: (ok: (v: Result) => unknown, failure?: (e: unknown) => unknown) => {
        const columnsOfPayload = Object.keys(date);
        const sets = columnsOfPayload.map((c, i) => `${c} = $${filters.length + i + 1}`);
        return Promise.resolve()
          .then(() =>
            client.query(
              `update public.${table} set ${sets.join(", ")}${clause()};`,
              [...values(), ...columnsOfPayload.map((c) => date[c])],
            ),
          )
          .then(() => ({ data: null, error: null }) as Result)
          .then(ok, failure);
      },
    };
    return api;
  };

  return {
    from: builder,
    rpc: async (name: string, params: Record<string, unknown>): Promise<Result> => {
      try {
        if (name === "fn_lead_adicionar_etiquetas" || name === "fn_contato_adicionar_etiquetas") {
          const id = String(
            name === "fn_lead_adicionar_etiquetas" ? params.p_lead : params.p_contato,
          );
          const r = await client.query(
            `select public.${name}($1::uuid, $2::uuid, $3::text[]) as resposta;`,
            [params.p_org, id, params.p_etiquetas],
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
    "insert into organizations(id,slug,legal_name,display_name) values($1::uuid,$1::text,'AddTag','AddTag')",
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


function eventOfRule(
  f: { org: string; lead: string; contato: string },
  client: pg.PoolClient,
  rule: string,
  context: Record<string, unknown>,
): ActionCtx {
  return {
    admin: adminOfTransaction(client),
    organizationId: f.org,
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

describe("two competing events on the same target", () => {
  it("⭐ business: the label of the event that arrives LATER does not erase the label of the first", async () => {
    const f = await fixture();
    const a = await pool.connect();
    const b = await pool.connect();
    const observer = await pool.connect();
    const bpid = (await b.query("select pg_backend_pid() pid")).rows[0].pid;
    try {
      await a.query("begin; set local statement_timeout='10s'");
      await b.query("begin; set local statement_timeout='10s'");

      const ruleLocal = randomUUID();
      const ruleB = randomUUID();

      const pending = getAction("add_tag")!.execute(
        eventOfRule(f, a, ruleLocal, { lead: { id: f.lead, contact_id: f.contato, tags: [] } }),
        { tags: ["produto-a"] },
      );
      await pending;

      const pendingB = getAction("add_tag")!.execute(
        eventOfRule(f, b, ruleB, { lead: { id: f.lead, contact_id: f.contato, tags: [] } }),
        { tags: ["origem-web"] },
      );
      await waitingLock(observer, bpid);

      await a.query("commit");
      const resultB = await pendingB;
      await b.query("commit");


      expect(await tagsOfDeal(f.lead)).toEqual(["produto-a", "origem-web"]);
      expect(resultB.status).toBe("success");


      expect(resultB.detail).toMatchObject({ added: ["origem-web"] });

      const ofEventB = (
        await pool.query(
          "select payload from event_log where entity_id=$1 and metadata->>'caused_by_rule'=$2",
          [f.lead, ruleB],
        )
      ).rows;
      expect(ofEventB).toHaveLength(1);
      expect(ofEventB[0].payload).toMatchObject({
        added_tags: ["origem-web"],
        tags: ["produto-a", "origem-web"],
      });
    } finally {
      await a.query("rollback").catch(() => undefined);
      await b.query("rollback").catch(() => undefined);
      a.release();
      b.release();
      observer.release();
    }
  });

  it("⭐ contact: same race, same outcome — `destino: contato` does not lose tag", async () => {
    const f = await fixture([], []);
    const a = await pool.connect();
    const b = await pool.connect();
    const observer = await pool.connect();
    const bpid = (await b.query("select pg_backend_pid() pid")).rows[0].pid;
    try {
      await a.query("begin; set local statement_timeout='10s'");
      await b.query("begin; set local statement_timeout='10s'");

      const pending = getAction("add_tag")!.execute(
        eventOfRule(f, a, randomUUID(), { contact: { id: f.contato, tags: [] } }),
        { tags: ["cliente"] },
      );
      await pending;

      const pendingB = getAction("add_tag")!.execute(
        eventOfRule(f, b, randomUUID(), { contact: { id: f.contato, tags: [] } }),
        { tags: ["inbox"] },
      );
      await waitingLock(observer, bpid);

      await a.query("commit");
      await pendingB;
      await b.query("commit");

      expect(await tagsOfContact(f.contato)).toEqual(["cliente", "inbox"]);
    } finally {
      await a.query("rollback").catch(() => undefined);
      await b.query("rollback").catch(() => undefined);
      a.release();
      b.release();
      observer.release();
    }
  });

  it("the same event (two rules, one execution after the other) continues as #2864 left", async () => {
    const f = await fixture();
    const client = await pool.connect();
    try {

      const rule1 = randomUUID();
      const rule2 = randomUUID();
      const photo = { lead: { id: f.lead, contact_id: f.contato, tags: [] as string[] } };

      await getAction("add_tag")!.execute(eventOfRule(f, client, rule1, structuredClone(photo)), {
        tags: ["produto-a"],
      });
      await getAction("add_tag")!.execute(eventOfRule(f, client, rule2, structuredClone(photo)), {
        tags: ["origem-web", "formulario"],
      });

      expect(await tagsOfDeal(f.lead)).toEqual(["produto-a", "origem-web", "formulario"]);
    } finally {
      client.release();
    }
  });
});

describe("who achieves the role", () => {
  it("neither anon nor authenticated perform the join — only service_role", async () => {
    const f = await fixture();
    const call = "select public.fn_lead_adicionar_etiquetas($1::uuid,$2::uuid,$3::text[])";
    for (const role of ["anon", "authenticated"]) {
      const c = await pool.connect();
      try {
        await c.query("begin");
        await c.query(`set local role ${role}`);
        await expect(
          c.query(call, [f.org, f.lead, ["invasor"]]),
        ).rejects.toMatchObject({ code: "42501" });
      } finally {
        await c.query("rollback");
        c.release();
      }
    }
    expect(await tagsOfDeal(f.lead)).toEqual([]);
  });

  it("business from ANOTHER organization returns null and records nothing", async () => {
    const owner = await fixture(["intacto"]);
    const other = await fixture();

    const r = await pool.query("select public.fn_lead_adicionar_etiquetas($1::uuid,$2::uuid,$3::text[])", [
      other.org,
      owner.lead,
      ["invasor"],
    ]);

    expect(r.rows[0].fn_lead_adicionar_etiquetas).toBeNull();
    expect(await tagsOfDeal(owner.lead)).toEqual(["intacto"]);
  });
});
