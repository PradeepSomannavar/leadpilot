import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedGov, GOV_ORG, GOV_SESSION, GOV_PIPELINE, GOV_STAGE } from "./gov-helpers";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 3,
});
beforeAll(() => seedGov());
afterAll(async () => {
  await pool.end();
});

describe("border: event progression is not conflict", () => {
  it("two events from the same contact, both observed without service, resolve to the SAME conversation", async () => {
    const contact = randomUUID(),
      lead = randomUUID();
    await pool.query("insert into contacts(id,organization_id,name) values($1,$2,'Progressão')", [
      contact,
      GOV_ORG,
    ]);
    await pool.query(
      "insert into crm_leads(id,organization_id,contact_id,pipeline_id,stage_id,title) values($1,$2,$3,$4,$5,'Progressão')",
      [lead, GOV_ORG, contact, GOV_PIPELINE, GOV_STAGE],
    );



    const snapshot = async () =>
      (await pool.query("select fn_service_observe_command($1,$2) s", [GOV_ORG, contact])).rows[0]
        .s;
    const emit = async (type: string, observed: unknown) =>
      (
        await pool.query("select emit_event($1,'crm_lead',$2,$3::jsonb,'{}',$4) id", [
          type,
          lead,
          JSON.stringify({ service_origin: { kind: "command", observed } }),
          GOV_ORG,
        ])
      ).rows[0].id;
    const first = await emit("lead.created", await snapshot());
    const second = await emit("lead.stage_changed", await snapshot());

    const resolves = async (event: string) =>
      (
        await pool.query("select fn_service_event_origin($1,$2,$3,$4) b", [
          GOV_ORG,
          event,
          contact,
          GOV_SESSION,
        ])
      ).rows[0].b;

    const a = await resolves(first);
    expect(a?.conversation_id, "a primeira origem abre o atendimento").toBeTruthy();
    const b = await resolves(second);
    expect(
      b?.conversation_id,
      "o segundo evento tem de pegar o MESMO atendimento, não morrer em service_stale",
    ).toBe(a.conversation_id);
  });

  it("event emitted WITHOUT origin (the frame route) gets the server stamp and resolves", async () => {
    const contact = randomUUID(),
      lead = randomUUID();
    await pool.query("insert into contacts(id,organization_id,name) values($1,$2,'Sem origem')", [
      contact,
      GOV_ORG,
    ]);
    await pool.query(
      "insert into crm_leads(id,organization_id,contact_id,pipeline_id,stage_id,title) values($1,$2,$3,$4,$5,'Sem origem')",
      [lead, GOV_ORG, contact, GOV_PIPELINE, GOV_STAGE],
    );

    const eventLocal = (
      await pool.query(
        "select emit_event('lead.stage_changed','crm_lead',$1,$2::jsonb,'{}',$3) id",
        [lead, JSON.stringify({ from_stage_id: null, to_stage_id: GOV_STAGE }), GOV_ORG],
      )
    ).rows[0].id;
    const row = (await pool.query("select payload from event_log where id=$1", [eventLocal])).rows[0]
      .payload;
    expect(
      row.service_origin?.kind,
      "o servidor tem de carimbar a origem que ele proíbe o chamador de mandar",
    ).toBe("command");
    expect(
      (await pool.query("select fn_service_event_origin($1,$2,$3) b", [GOV_ORG, eventLocal, contact]))
        .rows[0].b?.conversation_id,
      "e com o carimbo o evento resolve, em vez de morrer em stale_origin",
    ).toBeTruthy();
  });

  it("origin already present is not overwritten by the automatic stamp", async () => {
    const contact = randomUUID(),
      lead = randomUUID();
    await pool.query("insert into contacts(id,organization_id,name) values($1,$2,'Com origem')", [
      contact,
      GOV_ORG,
    ]);
    await pool.query(
      "insert into crm_leads(id,organization_id,contact_id,pipeline_id,stage_id,title) values($1,$2,$3,$4,$5,'Com origem')",
      [lead, GOV_ORG, contact, GOV_PIPELINE, GOV_STAGE],
    );
    const own = { kind: "command", observed: { marca: "veio-de-quem-emitiu" } };
    const eventLocal = (
      await pool.query(
        "select emit_event('lead.stage_changed','crm_lead',$1,$2::jsonb,'{}',$3) id",
        [lead, JSON.stringify({ service_origin: own }), GOV_ORG],
      )
    ).rows[0].id;
    expect(
      (await pool.query("select payload from event_log where id=$1", [eventLocal])).rows[0].payload
        .service_origin.observed.marca,
    ).toBe("veio-de-quem-emitiu");
  });

  it("direct caller CAS keeps refusing notice the world is over", async () => {


    const contact = randomUUID();
    await pool.query("insert into contacts(id,organization_id,name) values($1,$2,'Corrida')", [
      contact,
      GOV_ORG,
    ]);
    const observed = (await pool.query("select fn_service_observe($1,$2) s", [GOV_ORG, contact]))
      .rows[0].s;
    expect(observed.absent).toBe(true);
    await pool.query("select fn_service_begin($1,$2,null,$3)", [GOV_ORG, contact, observed]);
    await expect(
      pool.query("select fn_service_begin($1,$2,null,$3)", [GOV_ORG, contact, observed]),
    ).rejects.toMatchObject({ code: "PT409" });
  });
});
