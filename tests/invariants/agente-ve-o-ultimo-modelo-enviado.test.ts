import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getLeadContext } from "@/lib/agent-engine/edge/crm/get-lead-context";

import { GOV_ORG, GOV_SESSION, seedGov } from "./gov-helpers";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 5,
});

async function newContactEConversation(): Promise<{ contato: string; conversa: string }> {
  const contact = randomUUID();
  const conversation = randomUUID();
  await pool.query("insert into contacts(id,organization_id,display_name) values($1,$2,'Modelo')", [
    contact,
    GOV_ORG,
  ]);
  await pool.query(
    `insert into conversations(id,organization_id,contact_id,channel_session_id,status) values($1,$2,$3,$4,'open')`,
    [conversation, GOV_ORG, contact, GOV_SESSION],
  );
  return { contato: contact, conversa: conversation };
}

async function message(
  c: { contato: string; conversa: string },
  m: { direcao: "inbound" | "outbound"; tipo?: "text" | "template"; corpo: string; ha?: string },
): Promise<void> {
  const when = m.ha ? `now() - interval '${m.ha}'` : "clock_timestamp()";
  await pool.query(
    `insert into messages(id,organization_id,conversation_id,channel_session_id,contact_id,type,direction,status,sent_via,body,sent_at)
     values($1,$2,$3,$4,$5,$6,$7,$8,'ai',$9,${when})`,
    [
      randomUUID(),
      GOV_ORG,
      c.conversa,
      GOV_SESSION,
      c.contato,
      m.tipo ?? "text",
      m.direcao,
      m.direcao === "inbound" ? "received" : "sent",
      m.corpo,
    ],
  );
  await pool.query(`select fn_mark_conversation_message($1,$2,$3,${when})`, [c.conversa, m.direcao, m.corpo]);
}

async function closeService(conversation: string): Promise<void> {
  const { rows } = await pool.query("select service_revision from conversations where id=$1", [conversation]);
  await pool.query("select * from fn_service_status($1,$2,'closed',$3)", [
    GOV_ORG,
    conversation,
    rows[0].service_revision,
  ]);
}

async function context(c: { contato: string; conversa: string }, historyLimit = 20): Promise<string[]> {
  const r = await getLeadContext(
    pool,
    {} as never,
    { tenantId: GOV_ORG, leadId: c.contato, conversationId: c.conversa, fuso: "America/Sao_Paulo" },
    { historyLimit, maxTokens: 4000 },
  );
  if (!r.ok) throw new Error("contexto não montou");
  return r.context.messages.map((m) => m.body);
}

beforeAll(() => {
  seedGov();
});
afterAll(async () => {
  await pool.end();
});

describe("the last approved model enters the agent's history", () => {
  it("response days later, in a new service: the offer appears before the 'yes', the old dialogue does not", async () => {
    const c = await newContactEConversation();
    await message(c, { direcao: "inbound", corpo: "DIALOGO_ANTIGO_DO_CLIENTE", ha: "9 days" });
    await message(c, { direcao: "outbound", corpo: "RESPOSTA_ANTIGA_DO_AGENTE", ha: "9 days" });
    await message(c, { direcao: "outbound", tipo: "template", corpo: "OFERTA_COM_DESCONTO", ha: "8 days" });
    await closeService(c.conversa);
    await message(c, { direcao: "inbound", corpo: "Sim, quero" });

    const corpos = await context(c);
    expect(corpos).toEqual(["OFERTA_COM_DESCONTO", "Sim, quero"]);
  });

  it("model older than 30 days does not enter", async () => {
    const c = await newContactEConversation();
    await message(c, { direcao: "outbound", tipo: "template", corpo: "OFERTA_VELHA", ha: "31 days" });
    await closeService(c.conversa);
    await message(c, { direcao: "inbound", corpo: "Oi" });

    expect(await context(c)).toEqual(["Oi"]);
  });

  it("the model already in the window is not repeated; out of the last N messages, go back to the beginning", async () => {
    const c = await newContactEConversation();
    await message(c, { direcao: "inbound", corpo: "Quero o ventilador", ha: "2 hours" });
    await message(c, { direcao: "outbound", tipo: "template", corpo: "OFERTA_NA_JANELA", ha: "1 hour" });
    await message(c, { direcao: "inbound", corpo: "m1", ha: "50 minutes" });
    await message(c, { direcao: "outbound", corpo: "m2", ha: "40 minutes" });
    await message(c, { direcao: "inbound", corpo: "m3", ha: "30 minutes" });

    expect(await context(c)).toEqual(["Quero o ventilador", "OFERTA_NA_JANELA", "m1", "m2", "m3"]);
    expect(await context(c, 2)).toEqual(["OFERTA_NA_JANELA", "m2", "m3"]);
  });
});
