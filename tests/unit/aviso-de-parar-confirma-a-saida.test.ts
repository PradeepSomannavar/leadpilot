import { beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.fn();

vi.mock("@/app/api/v1/messages/_handler", () => ({
  sendMessageHandler: (...args: unknown[]) => send(...args),
}));
vi.mock("@/lib/escalacao/atendentes", () => ({
  carregarRosterDeAtendimento: vi.fn(async () => []),
  podeAssumirAgora: vi.fn(() => false),
}));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { avisarLeadDoCrm } from "@/lib/ai/handoff/aviso-ao-lead";
import { textoDoAviso } from "@/lib/escalacao/aviso-ao-lead";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONVERSATION = "33333333-3333-4333-8333-333333333333";
const CONTACT = "22222222-2222-4222-8222-222222222222";


const WITHOUT_TEAM = { total: 0, disponiveis: 0 };

let lastOfCustomer: string | null = null;
let readingOfCustomerFailure = false;

let filtersOfLast: Array<[string, unknown]> = [];

function database() {
  return {
    from(table: string) {
      if (table === "messages") {
        let direction = "";


        const filters: Array<[string, unknown]> = [];
        const chain: Record<string, unknown> = {
          select: () => chain,
          eq: (column: string, value: unknown) => {
            filters.push([column, value]);
            if (column === "direction") direction = String(value);
            return chain;
          },
          order: () => chain,
          limit: () =>
            Object.assign(

              Promise.resolve({
                data:
                  direction === "outbound"
                    ? [{ metadata: null, created_at: new Date().toISOString(), status: "sent" }]
                    : null,
                error: null,
              }),
              {

                maybeSingle: async () => {
                  filtersOfLast = [...filters];
                  if (readingOfCustomerFailure) throw new Error("PostgREST fora");
                  return {
                    data: lastOfCustomer === null ? null : { body: lastOfCustomer },
                    error: null,
                  };
                },
              },
            ),
        };
        return chain;
      }
      if (table === "organizations") {
        const chain: Record<string, unknown> = {
          select: () => chain,
          eq: () => chain,
          maybeSingle: async () => ({ data: { locale: "pt-BR" }, error: null }),
        };
        return chain;
      }
      throw new Error(`tabela inesperada: ${table}`);
    },
  } as never;
}

const ENTRY = {
  organizationId: ORG,
  conversationId: CONVERSATION,
  contactId: CONTACT,
  reason: "low_sentiment",
};

function bodySent(): string {
  expect(send).toHaveBeenCalledTimes(1);
  return (send.mock.calls[0] as unknown as [unknown, unknown, { body: string }])[2].body;
}

beforeEach(() => {
  send.mockReset();
  send.mockResolvedValue({ status: "sent", error_code: null });
  lastOfCustomer = null;
  readingOfCustomerFailure = false;
  filtersOfLast = [];
});

describe("warning when the mood escalates and the customer wrote 'stop'", () => {
  it("'Stop is not here' receives exit confirmation, not attendant text", async () => {
    lastOfCustomer = "Parar não é daqui";

    await avisarLeadDoCrm(database(), ENTRY);

    const body = bodySent();
    expect(body).toBe(textoDoAviso("suspeita_de_opt_out", WITHOUT_TEAM, CONTACT, "pt-BR"));
    expect(body).not.toMatch(/atendente humano|já te respondem|Já acionei o time/i);
  });

  it("patient's question ('is there a way to stop the pain?') continues with the generic phrase from before", async () => {
    lastOfCustomer = "tem como parar a dor?";

    await avisarLeadDoCrm(database(), ENTRY);

    expect(bodySent()).toBe(textoDoAviso("outro", WITHOUT_TEAM, CONTACT, "pt-BR"));
  });

  it("without a message from the customer to read, it continues with the generic phrase from before", async () => {
    lastOfCustomer = null;

    await avisarLeadDoCrm(database(), ENTRY);

    expect(bodySent()).toBe(textoDoAviso("outro", WITHOUT_TEAM, CONTACT, "pt-BR"));
  });

  it("reading that fails returns to the behavior it was before — and the warning goes away anyway", async () => {
    lastOfCustomer = "Parar não é daqui";
    readingOfCustomerFailure = true;

    await avisarLeadDoCrm(database(), ENTRY);

    expect(bodySent()).toBe(textoDoAviso("outro", WITHOUT_TEAM, CONTACT, "pt-BR"));
  });

  it("only the GENERIC reason is reevaluated: whoever asked for a person receives the sentence from whoever asked for a person", async () => {
    lastOfCustomer = "PARAR";

    await avisarLeadDoCrm(database(), { ...ENTRY, reason: "requested_human" });

    expect(bodySent()).toBe(textoDoAviso("pediu_humano", WITHOUT_TEAM, CONTACT, "pt-BR"));
  });

  it("reading the last message filters by organization AND by conversation, only those received", async () => {
    lastOfCustomer = "oi";

    await avisarLeadDoCrm(database(), ENTRY);


    expect(filtersOfLast).toEqual(
      expect.arrayContaining([
        ["organization_id", ORG],
        ["conversation_id", CONVERSATION],
        ["direction", "inbound"],
      ]),
    );
  });
});
