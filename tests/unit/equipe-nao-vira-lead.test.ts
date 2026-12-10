import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/campaigns/lead-source", () => ({
  conversationCampaignOrigin: vi.fn(async () => null),
  originMarker: vi.fn(() => ({ source: "campanha", source_metadata: {} })),
}));
vi.mock("@/lib/leads/activity-emitter", () => ({
  emitLeadActivity: vi.fn(async () => ({ ok: true })),
}));
vi.mock("@/lib/contacts/customer-from-appointment", () => ({
  readCustomerFromAddressBook: vi.fn(async () => false),
}));

import { ensureConversationLead } from "@/lib/leads/nascimento-do-lead";

const ORG = "org-1";

const CONTACT_BASE = {
  is_blocked: false,
  is_personal: false,
  display_name: "Sócio",
  name: "Sócio",
  phone_number: "5511999999999",
  source: null,
  source_metadata: null,
  first_service_at: null,
};

interface Scene {
  tags: string[] | null;
  settings: unknown;
  contactWrites: Record<string, unknown>[];
  nascimentos: number;
}

function adminFake(c: Scene) {
  const table = (name: string) => {
    const chain: Record<string, unknown> = {};
    const passes = () => chain;
    chain.select = passes;
    chain.eq = passes;
    chain.is = passes;
    chain.limit = passes;
    chain.order = passes;
    chain.update = (p: Record<string, unknown>) => {
      if (name === "contacts") c.contactWrites.push(p);
      return chain;
    };
    chain.maybeSingle = () => {
      if (name === "contacts")
        return Promise.resolve({ data: { ...CONTACT_BASE, tags: c.tags }, error: null });
      if (name === "organizations")
        return Promise.resolve({ data: { settings: c.settings }, error: null });
      if (name === "crm_leads") return Promise.resolve({ data: null, error: null });
      if (name === "crm_pipelines")
        return Promise.resolve({ data: { id: "funil-entrada" }, error: null });
      if (name === "crm_stages") return Promise.resolve({ data: { id: "etapa-1" }, error: null });
      return Promise.resolve({ data: null, error: null });
    };
    return chain;
  };
  return {
    from: (n: string) => table(n),
    rpc: async (fn: string) => {
      if (fn === "fn_nascer_lead_da_conversa") {
        c.nascimentos += 1;
        return { data: "lead-novo", error: null };
      }
      return { data: null, error: null };
    },
  } as never;
}

function newScene(parcial: Partial<Scene> = {}): Scene {
  return {
    tags: null,
    settings: { crm: { internal_contact_tags: ["interno"], team_contact_tags: ["socio"] } },
    contactWrites: [],
    nascimentos: 0,
    ...parcial,
  };
}

const DATA = {
  organizationId: ORG,
  contactId: "contato-1",
  conversationId: "conv-1",
  nomeDoContato: "Sócio",
};

beforeEach(() => vi.clearAllMocks());

describe("#3534 · team contact does not become a card", () => {
  it("team tag in the list → NO card is created, reason 'team_contact'", async () => {
    const c = newScene({ tags: ["socio"] });
    const r = await ensureConversationLead(adminFake(c), DATA);

    expect(r).toMatchObject({ criado: false, motivo: "contato_da_equipe" });
    expect(c.nascimentos).toBe(0);
  });

  it("the refusal does NOT touch the contact: the conversation continues in the Inbox and the AI continues to respond", async () => {
    const c = newScene({ tags: ["socio"] });
    await ensureConversationLead(adminFake(c), DATA);

    expect(c.contactWrites).toHaveLength(0);
  });

  it("the internal list continues to win with its reason (the two coexist)", async () => {
    const c = newScene({ tags: ["interno", "socio"] });
    const r = await ensureConversationLead(adminFake(c), DATA);
    expect(r).toMatchObject({ criado: false, motivo: "contato_interno" });
  });

  it("regressions: tag outside the two lists is born card; without the team list, 'socio' is born", async () => {
    const out = newScene({ tags: ["vip"] });
    expect(await ensureConversationLead(adminFake(out), DATA)).toMatchObject({ criado: true });

    const withoutList = newScene({ tags: ["socio"], settings: { crm: { internal_contact_tags: [] } } });
    expect(await ensureConversationLead(adminFake(withoutList), DATA)).toMatchObject({ criado: true });
  });
});
