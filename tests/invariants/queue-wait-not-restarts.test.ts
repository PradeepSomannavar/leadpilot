import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { GOV_ORG, GOV_SESSION, seedGov } from "./gov-helpers";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 3,
});

const contactInitial = randomUUID();

let base: Date;

function t(minutes: number): string {
  return new Date(base.getTime() + minutes * 60_000).toISOString();
}


let contact = contactInitial;

async function newConversation(): Promise<string> {
  const id = randomUUID();
  contact = randomUUID();
  await pool.query("insert into contacts(id,organization_id,display_name) values($1,$2,$3)", [
    contact,
    GOV_ORG,
    "Cliente da fila",
  ]);
  await pool.query(
    `insert into conversations(id,organization_id,contact_id,channel_session_id,status) values($1,$2,$3,$4,'open')`,
    [id, GOV_ORG, contact, GOV_SESSION],
  );
  return id;
}

async function message(conv: string, direction: "inbound" | "outbound", at: string) {
  await pool.query(
    `insert into messages(id,organization_id,conversation_id,channel_session_id,contact_id,type,direction,status,sent_via,body,sent_at)
     values($1,$2,$3,$4,$5,'text',$6,'received','ai','Mensagem de teste',$7::timestamptz)`,
    [randomUUID(), GOV_ORG, conv, GOV_SESSION, contact, direction, at],
  );
}


async function mark(conv: string, direction: "inbound" | "outbound", at: string) {
  await message(conv, direction, at);
  await pool.query("select fn_mark_conversation_message($1,$2,'Mensagem de teste',$3::timestamptz)", [
    conv,
    direction,
    at,
  ]);
}

async function row(conv: string) {
  const r = await pool.query(
    "select awaiting_since,last_inbound_at,last_outbound_at,service_closed_at from conversations where id=$1",
    [conv],
  );
  return r.rows[0] as {
    awaiting_since: Date | null;
    last_inbound_at: Date | null;
    last_outbound_at: Date | null;
    service_closed_at: Date | null;
  };
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

function blockOfBackfillOfAppendix(): string {
  const baseline = readFileSync(path.resolve(__dirname, "../../supabase/baseline.sql"), "utf8");
  const milestone = baseline.indexOf("(migration 0267) ----");
  expect(milestone, "apêndice da 0267 não encontrado no baseline.sql").toBeGreaterThan(-1);
  const start = baseline.indexOf("update public.conversations c", milestone);
  const end = baseline.indexOf("create or replace function public.fn_mark_conversation_message", milestone);
  expect(start).toBeGreaterThan(milestone);
  expect(end).toBeGreaterThan(start);
  return baseline.slice(start, end);
}

function columnsOfSendByCrm(): string[] {
  const source = readFileSync(
    path.resolve(__dirname, "../../app/api/v1/messages/_handler.ts"),
    "utf8",
  );
  const milestone = source.indexOf("const conversationUpdate");
  expect(milestone, "`conversationUpdate` não existe mais em _handler.ts").toBeGreaterThan(-1);
  const start = source.indexOf("} = {", milestone);
  expect(start, "objeto literal de `conversationUpdate` não encontrado").toBeGreaterThan(milestone);

  const columns: string[] = [];
  let depth = 0;
  for (const raw of source.slice(start + 4).split("\n")) {
    const row = raw.replace(/\/\/.*$/, "");
    if (depth === 1) {
      const name = /^\s*([a-z_]+):/.exec(row)?.[1];
      if (name) columns.push(name);
    }
    depth += (row.match(/[{[(]/g)?.length ?? 0) - (row.match(/[}\])]/g)?.length ?? 0);
    if (depth === 0 && columns.length > 0) break;
  }
  expect(columns.length, "nenhuma coluna lida de `conversationUpdate`").toBeGreaterThan(0);
  return columns;
}


async function sendByCrm(conv: string, instant: string) {
  const before = await row(conv);
  const values: Record<string, unknown> = {
    last_outbound_at: instant,
    last_message_at: instant,
    last_message_preview: "resposta pelo CRM",
    unread_count_for_assignee: 0,

    awaiting_since: before.last_inbound_at,
  };
  const columns = columnsOfSendByCrm();
  expect(
    columns.filter((c) => !(c in values)),
    "_handler.ts passou a escrever coluna que este espelho não sabe traduzir",
  ).toEqual([]);
  await pool.query(
    `update conversations set ${columns.map((c, i) => `${c} = $${i + 2}`).join(", ")} where id = $1`,
    [conv, ...columns.map((c) => values[c])],
  );
}

beforeAll(async () => {
  seedGov();
  await pool.query("insert into contacts(id,organization_id,display_name) values($1,$2,$3)", [
    contact,
    GOV_ORG,
    "Fila espera",
  ]);
  const r = await pool.query("select date_trunc('minute', now() - interval '6 hours') as base");
  base = r.rows[0].base;
});

afterAll(async () => {
  await pool.end();
});

describe("awaiting_since — waiting does not restart with each client message (0267)", () => {
  it("(a) insistence: inbound 10:00 mark 10:00; inbound 10:10 maintains 10:00", async () => {
    const conv = await newConversation();
    await mark(conv, "inbound", t(0));
    expect(iso((await row(conv)).awaiting_since)).toBe(t(0));
    await mark(conv, "inbound", t(10));
    const l = await row(conv);
    expect(iso(l.last_inbound_at)).toBe(t(10));
    expect(iso(l.awaiting_since)).toBe(t(0));
  });

  it("(b) outbound by the function responds all: returns to last_inbound_at; next inbound starts again", async () => {
    const conv = await newConversation();
    await mark(conv, "inbound", t(0));
    await mark(conv, "inbound", t(10));
    await mark(conv, "outbound", t(15));
    expect(iso((await row(conv)).awaiting_since)).toBe(t(10));
    await mark(conv, "inbound", t(20));
    expect(iso((await row(conv)).awaiting_since)).toBe(t(20));
  });

  it("(c) late inbound (sent_at < last_outbound_at) does not reopen the wait", async () => {
    const conv = await newConversation();
    await mark(conv, "inbound", t(0));
    await mark(conv, "outbound", t(15));
    const before = (await row(conv)).awaiting_since;
    expect(iso(before)).toBe(t(0));
    await mark(conv, "inbound", t(12));
    const l = await row(conv);
    expect(l.awaiting_since!.getTime()).toBeLessThanOrEqual(l.last_outbound_at!.getTime());
    expect(iso(l.awaiting_since)).not.toBe(t(12));
  });

  it("(d) border: service closed after waiting — the next inbound starts again", async () => {
    const conv = await newConversation();
    await mark(conv, "inbound", t(0));
    await mark(conv, "outbound", t(15));
    await mark(conv, "inbound", t(20));
    expect(iso((await row(conv)).awaiting_since)).toBe(t(20));
    await pool.query("select * from fn_service_status($1,$2,'closed',null)", [GOV_ORG, conv]);
    const closed = await row(conv);
    expect(closed.service_closed_at).not.toBeNull();
    expect(closed.service_closed_at!.getTime()).toBeGreaterThan(new Date(t(20)).getTime());
    const after = (
      await pool.query("select clock_timestamp() + interval '1 minute' as at")
    ).rows[0].at as Date;
    await mark(conv, "inbound", after.toISOString());
    expect(iso((await row(conv)).awaiting_since)).toBe(after.toISOString());
  });

  it("(e) appendix backfill: min of inbound without response; answered inherits last_inbound_at; reapplying is no-op", async () => {
    const block = blockOfBackfillOfAppendix();


    const waiting = await newConversation();
    await message(waiting, "inbound", t(0));
    await message(waiting, "outbound", t(5));
    await message(waiting, "inbound", t(10));
    await message(waiting, "inbound", t(20));

    const answered = await newConversation();
    await message(answered, "inbound", t(0));
    await message(answered, "outbound", t(5));

    const closedLocal = await newConversation();
    await message(closedLocal, "inbound", t(-60));
    await message(closedLocal, "inbound", t(-20));

    await pool.query(
      `update conversations set
         last_inbound_at = case id when $1::uuid then $4::timestamptz when $2::uuid then $5::timestamptz else $6::timestamptz end,
         last_outbound_at = case id when $1::uuid then $7::timestamptz when $2::uuid then $7::timestamptz else null end,
         service_closed_at = case id when $3::uuid then $8::timestamptz else null end,
         awaiting_since = null
       where id in ($1,$2,$3)`,
      [waiting, answered, closedLocal, t(20), t(0), t(-20), t(5), t(-30)],
    );

    await pool.query(block);
    expect(iso((await row(waiting)).awaiting_since)).toBe(t(10));
    expect(iso((await row(answered)).awaiting_since)).toBe(t(0));
    expect(iso((await row(closedLocal)).awaiting_since)).toBe(t(-20));

    const second = (await pool.query(block)) as unknown as pg.QueryResult[];
    expect(second.map((r) => r.rowCount)).toEqual([0, 0]);
    expect(iso((await row(waiting)).awaiting_since)).toBe(t(10));
  });

  it("(f) sent by CRM (direct update from the _handler, without the function) responds to everything: returns to last_inbound_at", async () => {
    const conv = await newConversation();
    await mark(conv, "inbound", t(0));
    await mark(conv, "inbound", t(10));
    await message(conv, "outbound", t(15));
    await sendByCrm(conv, t(15));
    const l = await row(conv);
    expect(iso(l.last_outbound_at)).toBe(t(15));
    expect(iso(l.awaiting_since)).toBe(iso(l.last_inbound_at));
  });

  it("(f2) after sending by CRM, the next inbound waits again", async () => {
    const conv = await newConversation();
    await mark(conv, "inbound", t(0));
    await mark(conv, "inbound", t(10));
    await sendByCrm(conv, t(15));
    await mark(conv, "inbound", t(20));
    expect(iso((await row(conv)).awaiting_since)).toBe(t(20));
  });
});
