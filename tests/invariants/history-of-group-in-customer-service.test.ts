import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getLeadContext } from "@/lib/agent-engine/edge/crm/get-lead-context";

import { seedGov, GOV_ORG, GOV_SESSION } from "./gov-helpers";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 3,
});

const OWNER = { name: "Dona", phone: "+5511999990000", lid: null };
const CUSTOMER = { name: "Client", phone: "+5511888880000", lid: null };

async function scenario(isGroup: boolean) {
  const ct = randomUUID();
  const conv = randomUUID();
  await pool.query("insert into contacts(id,organization_id,display_name) values($1,$2,$3)", [
    ct,
    GOV_ORG,
    "Sonda",
  ]);
  await pool.query(
    `insert into conversations(id,organization_id,contact_id,channel_session_id,channel,status,is_group,group_chat_id)
     values($1,$2,$3,$4,'whatsapp','open',$5,$6)`,
    [conv, GOV_ORG, ct, GOV_SESSION, isGroup, isGroup ? `${conv}@g.us` : null],
  );
  const msg = async (
    direction: "inbound" | "outbound",
    body: string,
    secondsBehind: number,
    remetente: typeof OWNER | null,
  ) => {
    await pool.query(
      `insert into messages(organization_id,conversation_id,channel_session_id,contact_id,type,direction,status,sent_via,body,sent_at,metadata)
       values($1,$2,$3,$4,'text',$5,$6,'external_device',$7,clock_timestamp() - make_interval(secs => $8),$9)`,
      [
        GOV_ORG,
        conv,
        GOV_SESSION,
        ct,
        direction,
        direction === "inbound" ? "delivered" : "sent",
        body,
        secondsBehind,
        {
          raw_type: "chat",
          ...(isGroup && direction === "inbound" && remetente !== null
            ? { group_sender: remetente }
            : {}),
        },
      ],
    );
  };
  await msg("inbound", "SONDA_PRIMEIRA", 120, OWNER);
  await msg("outbound", "SONDA_RESPOSTA", 60, null);
  await msg("inbound", "SONDA_ATUAL", 0, CUSTOMER);
  const r = await getLeadContext(
    pool,
    {} as never,
    { tenantId: GOV_ORG, leadId: ct, conversationId: conv, fuso: "America/Sao_Paulo" },
    { historyLimit: 20, maxTokens: 4000 },
  );
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.context;
}

beforeAll(() => seedGov());
afterAll(async () => {
  await pool.end();
});

describe("#2729 — group history in service", () => {
  it("1:1 control: shift sees all three messages", async () => {
    const ctx = await scenario(false);
    expect(ctx.messages.map((m) => m.body)).toEqual([
      "SONDA_PRIMEIRA",
      "SONDA_RESPOSTA",
      "SONDA_ATUAL",
    ]);
  });

  it("group released: shift sees the three messages (both causes fixed)", async () => {
    const ctx = await scenario(true);
    expect(ctx.messages.map((m) => m.body)).toEqual([
      "SONDA_PRIMEIRA",
      "SONDA_RESPOSTA",
      "SONDA_ATUAL",
    ]);
  });
});

describe("#2729 — each message received from the group reaches the model with whom it was written", () => {
  it("group: the two received bring the participant, and the sent one does not invent a", async () => {
    const ctx = await scenario(true);
    const received = ctx.messages.filter((m) => m.direction === "inbound");
    expect(received.map((m) => m.sender)).toEqual([
      { name: OWNER.name, phone: OWNER.phone },
      { name: CUSTOMER.name, phone: CUSTOMER.phone },
    ]);
    const sent = ctx.messages.find((m) => m.direction === "outbound");
    expect(sent).toBeDefined();
    expect(sent!.sender).toEqual({ name: "Mobile", phone: null });
  });

  it("1:1 control: the received one does not carry a participant — the author is the contact of the form", async () => {
    const ctx = await scenario(false);
    const received = ctx.messages.filter((m) => m.direction === "inbound");
    expect(received.every((m) => !("sender" in m))).toBe(true);

    const sent = ctx.messages.find((m) => m.direction === "outbound");
    expect(sent!.sender).toEqual({ name: "Mobile", phone: null });
  });
});
