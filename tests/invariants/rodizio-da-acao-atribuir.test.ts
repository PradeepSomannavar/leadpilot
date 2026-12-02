import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import {
  seedGov,
  GOV_ORG as org,
  GOV_AGENT_A as ana,
  GOV_AGENT_B as bruno,
  GOV_MANAGER as manager,
  GOV_VIEWER as viewer,
  GOV_PIPELINE as pipeline,
  GOV_STAGE as stage,
} from "./gov-helpers";

const pool = new Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 8,
});
const query = (text: string, args: unknown[] = []) => pool.query(text, args);

async function roleLocal(role: "anon" | "authenticated", user: string | null, text: string, args: unknown[] = []) {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query(`set local role ${role}`);
    if (user) await c.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user })]);
    return await c.query(text, args);
  } finally {
    await c.query("rollback");
    c.release();
  }
}

const OTHER_ORG = "cccccccc-0000-4000-8000-0000000020f1";
const TITULO = "lead-rodizio-da-acao";

type Person = { user_id: string; pausado?: boolean };

async function newRule(queue: Person[], organization = org): Promise<string> {
  const actions = [
    { type: "add_tag", config: { tags: ["antes"] } },
    { type: "assign_owner", config: { modo: "rodizio", fila: queue.map((p) => ({ user_id: p.user_id, pausado: p.pausado ?? false })) } },
  ];
  const r = await query(
    "insert into automation_rules(organization_id,name,trigger_event,actions,is_active) values($1,'rodízio de teste','lead.created',$2::jsonb,true) returning id",
    [organization, JSON.stringify(actions)],
  );
  return r.rows[0].id as string;
}

async function switchQueue(rule: string, queue: Person[]) {
  const actions = [{ type: "assign_owner", config: { modo: "rodizio", fila: queue.map((p) => ({ user_id: p.user_id, pausado: p.pausado ?? false })) } }];
  await query("update automation_rules set actions=$2::jsonb where id=$1", [rule, JSON.stringify(actions)]);
}

async function newRuleOfDestination(queue: Person[], organization = org): Promise<string> {
  const actions = [
    {
      type: "assign_owner",
      config: {
        modo: "destino",
        destinos: ["responsavel_do_negocio", "dono_da_carteira"],
        fallback: {
          modo: "rodizio",
          fila: queue.map((p) => ({ user_id: p.user_id, pausado: p.pausado ?? false })),
        },
      },
    },
  ];
  const r = await query(
    "insert into automation_rules(organization_id,name,trigger_event,actions,is_active) values($1,'rodízio de teste','lead.created',$2::jsonb,true) returning id",
    [organization, JSON.stringify(actions)],
  );
  return r.rows[0].id as string;
}

async function newLead(organization = org): Promise<string> {
  const r = await query(
    "insert into crm_leads(organization_id,pipeline_id,stage_id,title,source) values($1,$2,$3,$4,'webhook') returning id",
    [organization, pipeline, stage, TITULO],
  );
  return r.rows[0].id as string;
}

async function run(rule: string, lead: string, organization = org, event: string | null = null) {
  const r = await query("select public.fn_automation_rodizio_atribuir($1,$2,$3,$4) as d", [organization, rule, lead, event]);
  const owner = await query("select owner_user_id from crm_leads where id=$1", [lead]);
  return { desfecho: r.rows[0].d as { user_id?: string; posicao?: number; motivo?: string }, dono: owner.rows[0]?.owner_user_id as string | null };
}

async function time(rule: string) {
  return (await run(rule, await newLead())).dono;
}

beforeAll(async () => {
  seedGov();
  await query(
    "insert into organizations(id,slug,legal_name,display_name) values($1,'outra-org-rodizio-acao','Outra','Outra') on conflict do nothing",
    [OTHER_ORG],
  );
});
afterAll(() => pool.end());
beforeEach(async () => {
  await query("delete from automation_rules where organization_id = any($1) and name='rodízio de teste'", [[org, OTHER_ORG]]);
  await query("delete from crm_leads where organization_id = any($1) and title=$2", [[org, OTHER_ORG], TITULO]);
  await query("update user_organizations set revoked_at=null,role='agent' where organization_id=$1 and user_id=any($2)", [org, [ana, bruno]]);
});

describe("assign_owner action rotation", () => {
  it("take turns in the order of the queue and return to the first (A → B → A)", async () => {
    const rule = await newRule([{ user_id: ana }, { user_id: bruno }]);
    expect([await time(rule), await time(rule), await time(rule)]).toEqual([ana, bruno, ana]);
  });

  it("returns who and position, and records the owner by UPDATE (issues lead.assigned, the push)", async () => {
    const rule = await newRule([{ user_id: ana }, { user_id: bruno }]);
    const lead = await newLead();
    const r = await run(rule, lead);
    expect(r.desfecho).toEqual({ user_id: ana, posicao: 1 });
    expect(r.dono).toBe(ana);
    const row = await query("select owner_kind, owner_agent_id, assigned_at from crm_leads where id=$1", [lead]);
    expect(row.rows[0]).toMatchObject({ owner_kind: "user", owner_agent_id: null });
    expect(row.rows[0].assigned_at).not.toBeNull();
    const ev = await query(
      "select payload->>'to_user_id' para from event_log where organization_id=$1 and event_type='lead.assigned' and (payload->>'lead_id')::uuid=$2",
      [org, lead],
    );
    expect(ev.rows.map((e) => e.para)).toEqual([ana]);
    const hist = await query("select user_id, member_position from automation_rodizio_atribuicoes where lead_id=$1", [lead]);
    expect(hist.rows).toEqual([{ user_id: ana, member_position: 1 }]);
  });

  it("whoever is paused is skipped without leaving the queue, and returns when unpaused", async () => {
    const rule = await newRule([{ user_id: ana }, { user_id: bruno, pausado: true }]);
    expect([await time(rule), await time(rule)]).toEqual([ana, ana]);
    await switchQueue(rule, [{ user_id: ana }, { user_id: bruno }]);
    expect(await time(rule)).toBe(bruno);
  });

  it("revoked organization member does not receive lead", async () => {
    const rule = await newRule([{ user_id: ana }, { user_id: bruno }]);
    await query("update user_organizations set revoked_at=now() where organization_id=$1 and user_id=$2", [org, bruno]);
    expect([await time(rule), await time(rule)]).toEqual([ana, ana]);
  });

  it("viewer role does not receive a lead even though it is in the queue", async () => {
    const rule = await newRule([{ user_id: viewer }, { user_id: ana }]);
    expect([await time(rule), await time(rule)]).toEqual([ana, ana]);
  });

  it("Removing the last recipient from the queue does not restart the rotation", async () => {
    const rule = await newRule([{ user_id: ana }, { user_id: bruno }, { user_id: manager }]);
    expect([await time(rule), await time(rule)]).toEqual([ana, bruno]);
    await switchQueue(rule, [{ user_id: ana }, { user_id: manager }]);
    expect([await time(rule), await time(rule)]).toEqual([manager, ana]);
  });

  it("all paused: no one available, the lead remains without an owner and nothing enters the history", async () => {
    const rule = await newRule([{ user_id: ana, pausado: true }, { user_id: bruno, pausado: true }]);
    const lead = await newLead();
    const r = await run(rule, lead);
    expect(r.desfecho).toEqual({ motivo: "ninguem_disponivel" });
    expect(r.dono).toBeNull();
    const hist = await query("select count(*)::int n from automation_rodizio_atribuicoes where rule_id=$1", [rule]);
    expect(hist.rows[0].n).toBe(0);
  });

  it("empty queue and rule without rotation return the reason, without owner", async () => {
    const empty = await newRule([]);
    expect((await run(empty, await newLead())).desfecho).toEqual({ motivo: "fila_vazia" });
    const withoutRotation = await newRule([{ user_id: ana }]);
    await query(
      `update automation_rules set actions='[{"type":"assign_owner","config":{"user_id":"${ana}"}}]'::jsonb where id=$1`,
      [withoutRotation],
    );
    const r = await run(withoutRotation, await newLead());
    expect(r).toEqual({ desfecho: { motivo: "sem_rodizio" }, dono: null });
  });

  it("the SAME reprocessed event returns the same person, without a new line and without moving the queue", async () => {


    const rule = await newRule([{ user_id: ana }, { user_id: bruno }]);
    const lead = await newLead();
    const event = randomUUID();
    expect((await run(rule, lead, org, event)).desfecho).toEqual({ user_id: ana, posicao: 1 });

    await query("update crm_leads set owner_user_id=$2 where id=$1", [lead, manager]);
    const denovo = await run(rule, lead, org, event);
    expect(denovo).toEqual({ desfecho: { user_id: ana, posicao: 1 }, dono: manager });
    const hist = await query("select count(*)::int n from automation_rodizio_atribuicoes where rule_id=$1", [rule]);
    expect(hist.rows[0].n).toBe(1);

    expect((await run(rule, await newLead(), org, randomUUID())).dono).toBe(bruno);
  });

  it("the FALLBACK queue of the dynamic destination is the SAME queue as the round robin (#3804)", async () => {


    const rule = await newRuleOfDestination([{ user_id: ana }, { user_id: bruno }]);
    const lead = await newLead();
    const r = await run(rule, lead);
    expect(r.desfecho).toEqual({ user_id: ana, posicao: 1 });
    expect(r.dono).toBe(ana);
    const hist = await query("select user_id, member_position from automation_rodizio_atribuicoes where rule_id=$1", [rule]);
    expect(hist.rows).toEqual([{ user_id: ana, member_position: 1 }]);

    expect(await time(rule)).toBe(bruno);
  });

  it("four simultaneous leads are divided 2/2 (the lock is by rule)", async () => {
    const rule = await newRule([{ user_id: ana }, { user_id: bruno }]);
    const leads = await Promise.all([newLead(), newLead(), newLead(), newLead()]);
    const owners = (await Promise.all(leads.map((l) => run(rule, l)))).map((r) => r.dono);
    expect(owners.filter((d) => d === ana)).toHaveLength(2);
    expect(owners.filter((d) => d === bruno)).toHaveLength(2);
  });
});

describe("isolation and permissions", () => {
  it("rule from ANOTHER org does not assign (the queue is read from within the passed org)", async () => {
    const ruleOfOut = await newRule([{ user_id: ana }], OTHER_ORG);
    const lead = await newLead();
    const r = await run(ruleOfOut, lead, org);
    expect(r).toEqual({ desfecho: { motivo: "sem_rodizio" }, dono: null });
  });

  it("lead from ANOTHER organization is not touched by this rule", async () => {
    const rule = await newRule([{ user_id: ana }]);
    const pipelineLocal = await query(
      "insert into crm_pipelines(organization_id,name,slug) values($1,'Outra','outra-rodizio-acao') on conflict do nothing returning id",
      [OTHER_ORG],
    );
    const pipelineId =
      (pipelineLocal.rows[0]?.id as string | undefined) ??
      ((await query("select id from crm_pipelines where organization_id=$1 and slug='outra-rodizio-acao'", [OTHER_ORG])).rows[0].id as string);
    const stageLocal = await query(
      "insert into crm_stages(organization_id,pipeline_id,name,slug,position) values($1,$2,'Novo','novo',1000) on conflict do nothing returning id",
      [OTHER_ORG, pipelineId],
    );
    const stageId =
      (stageLocal.rows[0]?.id as string | undefined) ??
      ((await query("select id from crm_stages where pipeline_id=$1 and slug='novo'", [pipelineId])).rows[0].id as string);
    const leadOfOther = await query(
      "insert into crm_leads(organization_id,pipeline_id,stage_id,title) values($1,$2,$3,$4) returning id",
      [OTHER_ORG, pipelineId, stageId, TITULO],
    );
    const target = leadOfOther.rows[0].id as string;
    const r = await query("select public.fn_automation_rodizio_atribuir($1,$2,$3) as d", [org, rule, target]);
    expect(r.rows[0].d).toEqual({ motivo: "lead_nao_encontrado" });
    const owner = await query("select owner_user_id from crm_leads where id=$1", [target]);
    expect(owner.rows[0].owner_user_id).toBeNull();
    const hist = await query("select count(*)::int n from automation_rodizio_atribuicoes where rule_id=$1", [rule]);
    expect(hist.rows[0].n).toBe(0);
  });

  it("neither anon nor authenticated execute the role (the action calls with service_role)", async () => {
    const rule = await newRule([{ user_id: ana }]);
    const lead = await newLead();
    await expect(roleLocal("anon", null, "select public.fn_automation_rodizio_atribuir($1,$2,$3)", [org, rule, lead])).rejects.toThrow(/permission denied/);
    await expect(roleLocal("authenticated", manager, "select public.fn_automation_rodizio_atribuir($1,$2,$3)", [org, rule, lead])).rejects.toThrow(/permission denied/);
  });

  it("the history is read by the organization and is not writable by the API, nor by the manager", async () => {
    const rule = await newRule([{ user_id: ana }]);
    const lead = await newLead();
    await run(rule, lead);
    const read = await roleLocal("authenticated", ana, "select count(*)::int n from automation_rodizio_atribuicoes where rule_id=$1", [rule]);
    expect(read.rows[0].n).toBe(1);
    await expect(
      roleLocal("authenticated", manager, "insert into automation_rodizio_atribuicoes(organization_id,rule_id,lead_id,user_id,member_position) values($1,$2,$3,$4,1)", [org, rule, lead, ana]),
    ).rejects.toThrow(/permission denied/);
    await expect(roleLocal("anon", null, "select 1 from automation_rodizio_atribuicoes limit 1")).rejects.toThrow(/permission denied/);
  });
});
