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
  display_name: "Fulano",
  name: "Fulano",
  phone_number: "5511999999999",
  source: null,
  source_metadata: null,
  first_service_at: null,
};

interface Scene {
  tags: string[] | null;

  settings: unknown;
  leadAberto?: boolean;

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
      if (name === "contacts") return Promise.resolve({ data: { ...CONTACT_BASE, tags: c.tags }, error: null });
      if (name === "organizations") return Promise.resolve({ data: { settings: c.settings }, error: null });
      if (name === "crm_leads")
        return Promise.resolve({ data: c.leadAberto ? { id: "lead-aberto" } : null, error: null });
      if (name === "crm_pipelines") return Promise.resolve({ data: { id: "funil-entrada" }, error: null });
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
  return { tags: null, settings: { crm: { internal_contact_tags: ["interno", "equipe", "familia"] } }, contactWrites: [], nascimentos: 0, ...parcial };
}

const DATA = {
  organizationId: ORG,
  contactId: "contato-1",
  conversationId: "conv-1",
  nomeDoContato: "Fulano",
};

beforeEach(() => vi.clearAllMocks());

describe("#2353 · contact with internal tag does not become a card", () => {
  it("internal tag in the organization's list → NO card is created, reason 'internal_contact'", async () => {
    const c = newScene({ tags: ["interno"] });
    const r = await ensureConversationLead(adminFake(c), DATA);

    expect(r).toMatchObject({ criado: false, motivo: "contato_interno" });

    expect(c.nascimentos).toBe(0);
  });

  it("refusal is DIFFERENT from blocking: no writing to `contacts` (does not call is_blocked)", async () => {
    const c = newScene({ tags: ["familia"] });
    await ensureConversationLead(adminFake(c), DATA);

    expect(c.contactWrites).toHaveLength(0);
  });

  it("normalizes both sides: 'Internal' matches 'internal'", async () => {
    const c = newScene({ tags: [" Interno "] });
    const r = await ensureConversationLead(adminFake(c), DATA);
    expect(r).toMatchObject({ criado: false, motivo: "contato_interno" });
  });

  it("any of the tags on the list will do (team, family, ...)", async () => {
    for (const tag of ["equipe", "familia"]) {
      const c = newScene({ tags: ["cliente", tag] });
      const r = await ensureConversationLead(adminFake(c), DATA);
      expect(r).toMatchObject({ criado: false, motivo: "contato_interno" });
    }
  });
});

describe("#2353 · regressions — those who are NOT internal remain the same", () => {
  it("contact WITHOUT tag → the card is born in the entry funnel", async () => {
    const c = newScene({ tags: [] });
    const r = await ensureConversationLead(adminFake(c), DATA);

    expect(r).toMatchObject({ criado: true, leadId: "lead-novo", pipelineId: "funil-entrada" });
    expect(c.nascimentos).toBe(1);
  });

  it("tag that is NOT on the internal list (vip) does not prevent the card", async () => {
    const c = newScene({ tags: ["vip"] });
    const r = await ensureConversationLead(adminFake(c), DATA);
    expect(r).toMatchObject({ criado: true });
  });

  it("organization WITHOUT the list configured → no one is internal", async () => {
    const c = newScene({ tags: ["interno"], settings: {} });
    const r = await ensureConversationLead(adminFake(c), DATA);
    expect(r).toMatchObject({ criado: true });
  });
});
