import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

import type { SupabaseClient } from "@supabase/supabase-js";

import type { McpContext } from "@/lib/mcp/types";
import { crmRenderMessageTemplate } from "@/lib/mcp/tools/operacao";
import { ORG_ID, makeDb, negocio } from "@/tests/helpers/stages-db-double";

const TEMPLATE = "66666666-6666-4666-8666-666666666666";
const SHIFT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const DEAL_SHIFT = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const DEAL_OTHER = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const DEAL_WITHOUT_CONTACT = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const DEAL_NONEXISTENT = "ffffffff-ffff-4fff-8fff-ffffffffffff";

function database() {
  const db = makeDb({
    leads: [
      negocio(DEAL_SHIFT, "s1", { contact_id: SHIFT }),
      negocio(DEAL_OTHER, "s1", { contact_id: OTHER }),
      negocio(DEAL_WITHOUT_CONTACT, "s1", { contact_id: null }),
    ],
    contacts: [
      { id: SHIFT, organization_id: ORG_ID, name: "Ana", phone_number: "+5511900000001", email: null },
      { id: OTHER, organization_id: ORG_ID, name: "Bruno", phone_number: "+5511900000002", email: null },
    ],
  });
  (db.tabelas as unknown as Record<string, unknown[]>).message_templates = [
    {
      id: TEMPLATE,
      organization_id: ORG_ID,
      owner_user_id: null,
      title: "Saudação",
      body: "Olá {{nome}}, seu telefone é {{contact.phone_number}}",
    },
  ];
  return db;
}

function ctx(db: ReturnType<typeof makeDb>, contactShift?: string): McpContext {
  return {
    organizationId: ORG_ID,
    role: "ai_operator",
    actor: { type: "api_token", id: "tok-1" },
    apiTokenId: "tok-1",
    requestId: "req-1",
    supabase: db.client as unknown as SupabaseClient,
    ...(contactShift ? { contatoDoTurno: contactShift } : {}),
  };
}

type Order = Parameters<typeof crmRenderMessageTemplate.handler>[0];

async function fill(order: Omit<Order, "template_id">, contactShift?: string) {
  return (await crmRenderMessageTemplate.handler(
    { template_id: TEMPLATE, ...order } as Order,
    ctx(database(), contactShift),
  )) as Record<string, unknown>;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("crm_render_message_template with shift contact", () => {
  it("⭐ contact_id of another contact is rejected, and nothing comes out of it", async () => {
    const r = await fill({ contact_id: OTHER }, SHIFT);

    expect(r).toMatchObject({ permitido: false, motivo: "fora_da_conversa" });
    expect(JSON.stringify(r)).not.toContain("Bruno");
    expect(JSON.stringify(r)).not.toContain("+5511900000002");
  });

  it("⭐ other contact's deal lead_id is declined", async () => {
    const r = await fill({ lead_id: DEAL_OTHER }, SHIFT);

    expect(r).toMatchObject({ permitido: false, motivo: "fora_da_conversa" });
    expect(JSON.stringify(r)).not.toContain("Bruno");
  });

  it("⭐ contact_id of shift with lead_id of other contact is also declined", async () => {
    const r = await fill({ contact_id: SHIFT, lead_id: DEAL_OTHER }, SHIFT);

    expect(r).toMatchObject({ permitido: false, motivo: "fora_da_conversa" });
  });

  it("non-existent business and contactless business give the SAME refusal as other people's business", async () => {
    const alheio = await fill({ lead_id: DEAL_OTHER }, SHIFT);
    const nonexistent = await fill({ lead_id: DEAL_NONEXISTENT }, SHIFT);
    const withoutContact = await fill({ lead_id: DEAL_WITHOUT_CONTACT }, SHIFT);

    expect(nonexistent).toEqual(alheio);
    expect(withoutContact).toEqual(alheio);
  });

  it("without contact_id or lead_id, fill in with the shift contact", async () => {
    const r = await fill({}, SHIFT);

    expect(r.texto).toBe("Olá Ana, seu telefone é +5511900000001");
  });

  it("shift contact_id fills normally", async () => {
    const r = await fill({ contact_id: SHIFT }, SHIFT);

    expect(r.texto).toBe("Olá Ana, seu telefone é +5511900000001");
  });

  it("lead_id equal to the shift contact is the contact × business confusion: fill in with the contact", async () => {
    const r = await fill({ lead_id: SHIFT }, SHIFT);

    expect(r.texto).toBe("Olá Ana, seu telefone é +5511900000001");
  });

  it("shift business lead_id fills in with his contact", async () => {
    const r = await fill({ lead_id: DEAL_SHIFT }, SHIFT);

    expect(r.texto).toBe("Olá Ana, seu telefone é +5511900000001");
  });
});

describe("crm_render_message_template out of turn — nothing changes", () => {
  it("the integrator fills in any contact in the organization", async () => {
    const r = await fill({ contact_id: OTHER });

    expect(r.texto).toBe("Olá Bruno, seu telefone é +5511900000002");
  });

  it("and with any business of the organization", async () => {
    const r = await fill({ lead_id: DEAL_OTHER });

    expect(r.texto).toBe("Olá Bruno, seu telefone é +5511900000002");
  });
});
