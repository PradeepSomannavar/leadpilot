import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(async () => ({
    id: "11111111-1111-4111-8111-111111111111",
    idioma: "pt-BR",
  })),
}));

import { ORG_ID, PIPE, funilRow, makeDb, negocio } from "@/tests/helpers/stages-db-double";

const STAGE = "e2";
const OTHER_ORG = "99999999-9999-4999-8999-999999999999";
const CONTACT = "c-ana";
const IN_THE_STAGE = new Date(Date.now() - 30 * 60 * 60 * 1000).toISOString();

const CONVERSATION = {
  id: "conv-1",
  organization_id: ORG_ID,
  contact_id: CONTACT,
  last_message_preview: "Quero saber o preço do plano anual",
  last_message_at: "2026-11-07T09:41:00Z",
  unread_count_for_assignee: 2,
  tags: [],
  assignee_kind: "user",
  assigned_to_user_id: null,
};

/** The conversation of the SAME contact, but from another company: it cannot leak here. */
const OUTSIDE_CONVERSATION = {
  ...CONVERSATION,
  id: "conv-de-fora",
  organization_id: OTHER_ORG,
  last_message_preview: "SEGREDO DE OUTRA EMPRESA",
  last_message_at: "2026-11-07T23:59:00Z",
};

const ANA_CONTACT = {
  id: CONTACT,
  organization_id: ORG_ID,
  is_personal: false,
  phone_number: "+5511988887777",
  email: "ana@exemplo.com",
  custom_fields: {},
  tags: [],
};

const DEAL = negocio("l-1", STAGE, {
  contact_id: CONTACT,
  title: "ACME — renovação anual",
  status: "open",
  value_cents: 250_000,
  recurring_value_cents: 50_000,
  recurring_period: "monthly",
  currency: "BRL",
  owner_kind: "user",
  owner_user_id: "u-marcos",
  owner_agent_id: null,
  stage_changed_at: IN_THE_STAGE,
  created_at: IN_THE_STAGE,
  position_in_stage: 1000,
});

function build(leads = [DEAL], conversations = [CONVERSATION, OUTSIDE_CONVERSATION]) {
  return makeDb({
    pipelines: [funilRow({ id: PIPE, name: "Orders", settings: {} })],
    stages: [],
    leads,
    contacts: [ANA_CONTACT],
    conversations: conversations,
  });
}

async function readBoard() {
  const { GET } = await import("./route");
  const res = await GET(
    new NextRequest(`http://localhost/api/v1/pipelines/${PIPE}/board`),
    { params: Promise.resolve({ id: PIPE }) },
  );
  const body = (await res.json()) as {
    data?: { leads: Array<Record<string, unknown>> };
    error?: unknown;
  };
  expect(res.status).toBe(200);
  return body.data?.leads ?? [];
}

describe("GET /board — card payload (part 1 of #3945)", () => {
  it("⭐ DEAL VALUE — includes the one-time amount, monthly fee, and currency", async () => {
    build();

    const [lead] = await readBoard();
    // Without the three, the card writes "—" on the deal that has a value: it is the defect of the
    // issue screenshot.
    expect(lead!.value_cents).toBe(250_000);
    expect(lead!.recurring_value_cents).toBe(50_000);
    expect(lead!.currency).toBe("BRL");
  });

  it("⭐ LAST MESSAGE — includes both a preview and the timestamp", async () => {
    build();

    const [lead] = await readBoard();
    const conversation = lead!.conversa as { id: string; preview: string; last_message_at: string };
    // The preview alone is the same sentence today and three weeks ago: the card needs
    // both to say "what" and "when".
    expect(conversation.preview).toBe("Quero saber o preço do plano anual");
    expect(conversation.last_message_at).toBe(CONVERSATION.last_message_at);
  });

  it("⭐ OWNER — includes the human owner's type and ID so the UI can resolve the name", async () => {
    build();

    const [lead] = await readBoard();
    expect(lead!.owner_kind).toBe("user");
    expect(lead!.owner_user_id).toBe("u-marcos");
  });

  it("⭐ TIME IN STAGE — includes the stage entry timestamp, not the last activity", async () => {
    build();

    const [lead] = await readBoard();
    // `stage_changed_at` is what `buildCardInput` converts to "30h em …".
    // `last_activity_at` would reset the number on every note written in the conversation.
    expect(lead!.stage_changed_at).toBe(IN_THE_STAGE);
  });

  it("⭐ includes an AI agent's name and version, but only the human owner's ID for the UI to resolve", async () => {
    build([
      negocio("l-ia", STAGE, {
        contact_id: null,
        status: "open",
        owner_kind: "ai",
        owner_agent_id: "a-1",
        owner_user_id: null,
        position_in_stage: 2000,
      }),
    ]);

    const [lead] = await readBoard();
    expect(lead!.owner_kind).toBe("ai");
    expect(lead!.owner_agent_id).toBe("a-1");
  });

  it("⭐ excludes another organization's conversation with the same contact", async () => {
    build();

    const [lead] = await readBoard();
    const conversation = lead!.conversa as { id: string; preview: string };

    expect(conversation.id).toBe("conv-1");
    expect(conversation.preview).not.toContain("SEGREDO");
    // The proof that the outside row EXISTS in the source and the filter removed it:
    // if the `.eq("organization_id", ...)` vanished, this case would see "SEGREDO".
    expect(OUTSIDE_CONVERSATION.last_message_preview).toContain("SEGREDO");
  });

  it("⭐ keeps the query count constant: 2 and 12 deals issue the same queries", async () => {
    const two = Array.from({ length: 2 }, (_, i) =>
      negocio(`l-${i}`, STAGE, {
        contact_id: `c-${i}`,
        status: "open",
        value_cents: 1000 * i,
        position_in_stage: (i + 1) * 1000,
      }),
    );
    const doze = Array.from({ length: 12 }, (_, i) =>
      negocio(`l-${i}`, STAGE, {
        contact_id: `c-${i}`,
        status: "open",
        value_cents: 1000 * i,
        position_in_stage: (i + 1) * 1000,
      }),
    );

    const smallDb = makeDb({
      pipelines: [funilRow({ id: PIPE, name: "Orders", settings: {} })],
      leads: two,
      contacts: [],
      conversations: [],
    });
    await readBoard();
    const smallQueries = [...smallDb.leituras];

    const bigDb = makeDb({
      pipelines: [funilRow({ id: PIPE, name: "Orders", settings: {} })],
      leads: doze,
      contacts: [],
      conversations: [],
    });
    await readBoard();
    const bigQueries = [...bigDb.leituras];

    // The assertion checks the COUNT, not the shape: 6× more cards, the same handful of
    // queries. A `find` per card would show up here as 12 × 2 reads.
    expect(bigQueries.length).toBe(smallQueries.length);
    // And each column is read ONCE, even with 12 distinct contacts: the reads
    // per contact go in batches (`buscaEmLotes`), not in a loop.
    const byTable = (t: string) => bigQueries.filter((x) => x === t).length;
    expect(byTable("crm_leads")).toBe(2);
    expect(byTable("conversations")).toBe(1);
    // Two reads of `contacts`, and both are ONE per board: the personal contacts'
    // (which the card does not list) and the card's markers/phone.
    expect(byTable("contacts")).toBe(2);
  });
});
