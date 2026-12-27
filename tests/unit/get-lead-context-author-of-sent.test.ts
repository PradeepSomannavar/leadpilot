import { describe, expect, it } from "vitest";

import { getLeadContext } from "@/lib/agent-engine/edge/crm/get-lead-context";

const PERSON = "11111111-1111-4111-8111-111111111111";
const OTHER_PERSON = "22222222-2222-4222-8222-222222222222";


const GROUP = { name: "Dona", phone: null, lid: null };

type Row = Record<string, unknown>;


function row(extra: Row): Row {
  return {
    direction: "outbound",
    type: "text",
    body: "texto",
    media_url: null,
    media_storage_path: null,
    media_mime: null,
    media_derived_text: null,
    sent_at: new Date("2026-11-10T12:00:00Z"),
    metadata: {},
    sent_via: "crm",
    sent_by_user_id: null,
    ...extra,
  };
}

interface Query {
  sql: string;
  params: unknown[];
}

function dbFalse(
  messages: Row[],
  names: Array<{ user_id: string; full_name: string | null }> = [],
) {
  const queries: Query[] = [];
  return {
    consultas: queries,
    db: {
      query: async (sql: string, params: unknown[]) => {
        queries.push({ sql, params });
        if (sql.includes("from contacts")) {
          return {
            rows: [
              {
                name: "Carlos",
                display_name: null,
                email: null,
                phone_number: "+551****0000",
                tags: [],
                is_blocked: false,
                is_personal: false,
                source: "whatsapp",
                consent: null,
                is_anonymized: false,
              },
            ],
          };
        }
        if (sql.includes("from messages")) return { rows: messages };
        if (sql.includes("select id from conversations")) return { rows: [{ id: "conv-1" }] };
        if (sql.includes("fn_nomes_dos_membros")) return { rows: names };
        return { rows: [] };
      },
    },
  };
}

const KNOBS = { historyLimit: 20, maxTokens: 100_000 };
const ENTRY = { tenantId: "org-1", leadId: "contato-1", fuso: "America/Sao_Paulo" };

async function context(
  messages: Row[],
  names: Array<{ user_id: string; full_name: string | null }> = [],
) {
  const { db, consultas: queries } = dbFalse(messages, names);
  const r = await getLeadContext(db as never, {} as never, ENTRY, KNOBS);
  if (!r.ok) throw new Error(JSON.stringify(r));
  return { ctx: r.context, consultas: queries };
}

describe("#4580 — history tells who wrote each message sent", () => {
  it("agent A, agent B and one person from the team arrive as THREE authors", async () => {

    const { ctx } = await context(
      [
        row({ id: "m4", direction: "inbound", sent_via: "external_device" }),
        row({ id: "m3", sent_via: "user", sent_by_user_id: PERSON }),
        row({ id: "m2", sent_via: "ai", metadata: { ai_actor_id: "run-2", ai_actor_name: "Bia" } }),
        row({ id: "m1", sent_via: "ai", metadata: { ai_actor_id: "run-1", ai_actor_name: "Clara" } }),
      ],
      [{ user_id: PERSON, full_name: "Andreia Cristina de Souza" }],
    );

    expect(ctx.messages.map((m) => m.sender)).toEqual([
      { name: "IA · Clara", phone: null },
      { name: "IA · Bia", phone: null },
      { name: "Atendente · Andreia", phone: null },
      undefined,
    ]);

    const authors = ctx.messages.map((m) => m.sender?.name);
    expect(new Set(authors.filter((n) => n !== undefined)).size).toBe(3);
  });

  it("the author travels in the SAME field and shape as the group — no second field", async () => {
    const { ctx } = await context([
      row({ id: "m1", sent_via: "ai", metadata: { ai_actor_name: "Clara" } }),
    ]);
    expect(Object.keys(ctx.messages[0]!.sender!)).toEqual(["name", "phone"]);
    expect(ctx.messages[0]!.sender).toEqual({ name: "IA · Clara", phone: null });
  });

  it("received 1:1 remains without author, and the group remains with the participant", async () => {
    const { ctx } = await context([
      row({ id: "m3", direction: "inbound", metadata: { group_sender: GROUP } }),
      row({ id: "m2", direction: "inbound", metadata: { raw_type: "chat" } }),
      row({ id: "m1", sent_via: "ai", metadata: { ai_actor_name: "Clara" } }),
    ]);
    const received = ctx.messages.filter((m) => m.direction === "inbound");
    expect(received[0]).not.toHaveProperty("sender");
    expect(received[1]!.sender).toEqual({ name: GROUP.name, phone: GROUP.phone });
  });

  it("old record without author does not overturn the assembly or invent a name", async () => {
    const { ctx } = await context([
      row({ id: "m4" }),
      row({ id: "m3", sent_via: "crm", sent_by_user_id: null }),
      row({ id: "m2", sent_via: "ai", metadata: null }),
      row({ id: "m1", sent_via: null, metadata: null }),
    ]);
    expect(ctx.messages.map((m) => m.sender)).toEqual([
      undefined,
      { name: "AI", phone: null },
      { name: "Agent", phone: null },
      { name: "Agent", phone: null },
    ]);
  });

  it("whoever sent it through the screen comes out with the name resolved in ONE query of different ids", async () => {
    const { consultas: queries } = await context(
      [
        row({ id: "m3", sent_via: "user", sent_by_user_id: PERSON }),
        row({ id: "m2", sent_via: "crm", sent_by_user_id: PERSON }),
        row({ id: "m1", sent_via: "user", sent_by_user_id: OTHER_PERSON }),
      ],
      [
        { user_id: PERSON, full_name: "Andreia Cristina" },
        { user_id: OTHER_PERSON, full_name: "Thamyres" },
      ],
    );
    const ofNames = queries.filter((c) => c.sql.includes("fn_nomes_dos_membros"));
    expect(ofNames).toHaveLength(1);
    expect(ofNames[0]!.params).toEqual(["org-1", [OTHER_PERSON, PERSON]]);
  });

  it("the history query reads the sender column in BOTH windows", async () => {
    const { consultas: queries } = await context([row({ id: "m1", sent_via: "ai" })]);
    const history = queries.find((c) => c.sql.includes("from messages"));
    expect(history).toBeDefined();


    expect(history!.sql.split("sent_via, sent_by_user_id, sent_on_behalf_of_user_id").length - 1).toBe(2);
  });

  it("'in the name of' is only valid with the column recorded by the server, the same guard as the balloon", async () => {
    const { ctx } = await context([
      row({
        id: "m2",
        sent_via: "ai",
        sent_on_behalf_of_user_id: null,
        metadata: { ai_actor_name: "Clara", sent_on_behalf: { user_name: "Outro Nome" } },
      }),
      row({
        id: "m1",
        sent_via: "system",
        sent_on_behalf_of_user_id: PERSON,
        metadata: { sent_on_behalf: { user_name: "Andreia Cristina de Souza", token_name: "ERP" } },
      }),
    ]);
    expect(ctx.messages.map((m) => m.sender)).toEqual([

      { name: "Atendente · Andreia", phone: null },

      { name: "IA · Clara", phone: null },
    ]);
  });

  it("conversation without sending people don't pay for name consultation", async () => {
    const { consultas: queries } = await context([
      row({ id: "m2", direction: "inbound" }),
      row({ id: "m1", sent_via: "ai", metadata: { ai_actor_name: "Clara" } }),
    ]);
    expect(queries.some((c) => c.sql.includes("fn_nomes_dos_membros"))).toBe(false);
  });
});
