import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/campaigns/lead-source", () => ({
  conversationCampaignOrigin: vi.fn(async () => null),
  originMarker: vi.fn(() => ({ source: "campanha", source_metadata: {} })),
}));
vi.mock("@/lib/leads/activity-emitter", () => ({ emitLeadActivity: vi.fn(async () => ({ ok: true })) }));
vi.mock("@/lib/contacts/customer-from-appointment", () => ({ readCustomerFromAddressBook: vi.fn(async () => false) }));

import { ensureConversationLead } from "@/lib/leads/nascimento-do-lead";
import { consentWithNotInterested } from "@/lib/lgpd/sem-interesse";

interface Scene {
  consent: unknown;
  metadataDaConversa: Record<string, unknown> | null;
  nascimentos: number;

  leiturasDaConversa: Array<Array<[string, unknown]>>;
}

function adminFake(c: Scene) {
  const table = (name: string) => {
    const chain: Record<string, unknown> = {};
    const passes = () => chain;
    for (const m of ["select", "eq", "is", "in", "limit", "order", "neq", "not", "gte", "lte"]) chain[m] = passes;
    if (name === "conversations") {
      const filters: Array<[string, unknown]> = [];
      c.leiturasDaConversa.push(filters);
      chain.eq = (column: string, value: unknown) => {
        filters.push([column, value]);
        return chain;
      };
    }
    chain.update = passes;
    chain.maybeSingle = () => {
      if (name === "contacts")
        return Promise.resolve({
          data: {
            is_blocked: false,
            is_personal: false,
            display_name: "Oficina do Zé",
            name: "Oficina do Zé",
            phone_number: "5585999999999",
            source: "prospecting",
            source_metadata: null,
            first_service_at: null,
            tags: [],
            consent: c.consent,
          },
          error: null,
        });
      if (name === "conversations") return Promise.resolve({ data: { metadata: c.metadataDaConversa }, error: null });
      if (name === "organizations") return Promise.resolve({ data: { settings: {} }, error: null });
      if (name === "crm_pipelines") return Promise.resolve({ data: { id: "funil-entrada" }, error: null });
      if (name === "crm_stages") return Promise.resolve({ data: { id: "etapa-1" }, error: null });
      return Promise.resolve({ data: null, error: null });
    };
    chain.then = (resolve: (v: unknown) => void) => Promise.resolve({ data: [], error: null }).then(resolve);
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

const refusalAgo = (ms: number) =>
  consentWithNotInterested({}, { agora: new Date(Date.now() - ms).toISOString(), origem: "conversa_de_prospeccao" });
const REFUSAL = refusalAgo(60 * 1000);
const DATA = { organizationId: "org-1", contactId: "contato-1", conversationId: "conv-1", nomeDoContato: "Oficina do Zé" };

let scene: Scene;
beforeEach(() => {
  vi.clearAllMocks();
  scene = {
    consent: REFUSAL,
    metadataDaConversa: { prospecting_campaign_id: "campanha-1" },
    nascimentos: 0,
    leiturasDaConversa: [],
  };
});

describe("D3 · the prospecting card is not reborn", () => {
  it("'no interest' refusal + prospecting conversation → no card", async () => {
    const r = await ensureConversationLead(adminFake(scene), DATA);
    expect(r).toMatchObject({ criado: false, motivo: "sem_interesse_na_prospeccao" });
    expect(scene.nascimentos).toBe(0);
  });

  it("the same refusal in a conversation that is NOT prospecting → the card is born as always", async () => {
    scene.metadataDaConversa = { origem: "inbox" };
    const r = await ensureConversationLead(adminFake(scene), DATA);
    expect(r).toMatchObject({ criado: true });
  });

  it("every reading of the conversation leads to about the organization and the id", async () => {
    await ensureConversationLead(adminFake(scene), DATA);
    expect(scene.leiturasDaConversa.length).toBeGreaterThan(0);
    for (const filters of scene.leiturasDaConversa) {
      expect(filters).toEqual(
        expect.arrayContaining([
          ["organization_id", "org-1"],
          ["id", "conv-1"],
        ]),
      );
    }
  });

  it("within the farewell window (5 hours later), the 'ok, thank you' still doesn't open the card", async () => {
    scene.consent = refusalAgo(5 * 60 * 60 * 1000);
    const r = await ensureConversationLead(adminFake(scene), DATA);
    expect(r).toMatchObject({ criado: false, motivo: "sem_interesse_na_prospeccao" });
  });

  it("whoever comes back weeks later to buy, in the SAME prospecting conversation, gets a card", async () => {
    scene.consent = refusalAgo(20 * 24 * 60 * 60 * 1000);
    const r = await ensureConversationLead(adminFake(scene), DATA);
    expect(r).toMatchObject({ criado: true });
    expect(scene.nascimentos).toBe(1);
  });

  it("without refusal, the prospecting conversation opens the card as always (the guard does not extend)", async () => {
    scene.consent = {};
    const r = await ensureConversationLead(adminFake(scene), DATA);
    expect(r).toMatchObject({ criado: true });
  });
});
