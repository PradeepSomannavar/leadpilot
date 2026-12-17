import { describe, expect, it } from "vitest";

import { resolveNoticeDestination } from "@/lib/escalation/notice-destination";

const CONVERSATION = "11111111-1111-4111-8111-111111111111";
const VENDEDOR_OF_DEAL = "22222222-2222-4222-8222-222222222222";
const OWNER_OF_PORTFOLIO = "33333333-3333-4333-8333-333333333333";
const NUMBER_OF_COMPANY = "+5531999990000";

function withResponsible(destinations: Record<string, string | null>) {
  return new Map<string, string | null>(Object.entries(destinations));
}


const CONFIG_RESPONSIBLE = { destino_modo: "responsavel", telefone_destino: NUMBER_OF_COMPANY };

const CONVERSATION_ASSIGNED = { assigned_to_user_id: CONVERSATION, assignee_kind: "human" };
const DEAL_OF_VENDEDOR = { owner_user_id: VENDEDOR_OF_DEAL, owner_kind: "human" };
const CONTACT_WITH_PORTFOLIO = { carteira_user_id: OWNER_OF_PORTFOLIO };

describe("resolveDestinoDoAviso — the order of the links (#3803)", () => {
  it("talk to the person responsible: he is the one who receives it, via WhatsApp on his profile", () => {
    const r = resolveNoticeDestination({
      config: CONFIG_RESPONSIBLE,
      conversa: CONVERSATION_ASSIGNED,
      negocio: DEAL_OF_VENDEDOR,
      contato: CONTACT_WITH_PORTFOLIO,
      whatsapps: withResponsible({
        [CONVERSATION]: "+5531988881111",
        [VENDEDOR_OF_DEAL]: "+5531988882222",
        [OWNER_OF_PORTFOLIO]: "+5531988883333",
      }),
    });
    expect(r).toEqual({
      telefone: "+5531988881111",
      origem: "responsavel_da_conversa",
      user_id: CONVERSATION,
      descartes: [],
    });
  });

  it("no assigned conversation: falls to the person responsible for the open business", () => {
    const r = resolveNoticeDestination({
      config: CONFIG_RESPONSIBLE,
      conversa: { assigned_to_user_id: null, assignee_kind: "human" },
      negocio: DEAL_OF_VENDEDOR,
      contato: CONTACT_WITH_PORTFOLIO,
      whatsapps: withResponsible({
        [VENDEDOR_OF_DEAL]: "+5531988882222",
        [OWNER_OF_PORTFOLIO]: "+5531988883333",
      }),
    });
    expect(r.origem).toBe("responsavel_do_negocio");
    expect(r.telefone).toBe("+5531988882222");
    expect(r.user_id).toBe(VENDEDOR_OF_DEAL);
    expect(r.descartes).toEqual([{ elo: "responsavel_da_conversa", motivo: "ausente" }]);
  });

  it("no deal: falls to the owner of the contact's wallet", () => {
    const r = resolveNoticeDestination({
      config: CONFIG_RESPONSIBLE,
      conversa: null,
      negocio: null,
      contato: CONTACT_WITH_PORTFOLIO,
      whatsapps: withResponsible({ [OWNER_OF_PORTFOLIO]: "+5531988883333" }),
    });
    expect(r.origem).toBe("dono_da_carteira");
    expect(r.telefone).toBe("+5531988883333");
    expect(r.descartes.map((d) => d.elo)).toEqual(["responsavel_da_conversa", "responsavel_do_negocio"]);
  });

  it("without anyone: the notice goes to the company number", () => {
    const r = resolveNoticeDestination({
      config: CONFIG_RESPONSIBLE,
      conversa: null,
      negocio: null,
      contato: null,
      whatsapps: new Map(),
    });
    expect(r).toEqual({
      telefone: NUMBER_OF_COMPANY,
      origem: "numero_da_empresa",
      user_id: null,
      descartes: [
        { elo: "responsavel_da_conversa", motivo: "ausente" },
        { elo: "responsavel_do_negocio", motivo: "ausente" },
        { elo: "dono_da_carteira", motivo: "ausente" },
      ],
    });
  });

  it("link with a person but WITHOUT a phone number in the profile falls to the next one, and the reason for discarding is `sem_telefone`", () => {
    const r = resolveNoticeDestination({
      config: CONFIG_RESPONSIBLE,
      conversa: CONVERSATION_ASSIGNED,
      negocio: DEAL_OF_VENDEDOR,
      contato: CONTACT_WITH_PORTFOLIO,
      whatsapps: withResponsible({
        [CONVERSATION]: null,
        [VENDEDOR_OF_DEAL]: "   ",
        [OWNER_OF_PORTFOLIO]: "+5531988883333",
      }),
    });
    expect(r.origem).toBe("dono_da_carteira");
    expect(r.telefone).toBe("+5531988883333");
    expect(r.descartes).toEqual([
      { elo: "responsavel_da_conversa", motivo: "sem_telefone" },
      { elo: "responsavel_do_negocio", motivo: "sem_telefone" },
    ]);
  });

  it("the last link without a phone also falls under the company number — and it says why", () => {
    const r = resolveNoticeDestination({
      config: CONFIG_RESPONSIBLE,
      conversa: null,
      negocio: null,
      contato: CONTACT_WITH_PORTFOLIO,
      whatsapps: withResponsible({ [OWNER_OF_PORTFOLIO]: null }),
    });
    expect(r.origem).toBe("numero_da_empresa");
    expect(r.telefone).toBe(NUMBER_OF_COMPANY);
    expect(r.descartes).toContainEqual({ elo: "dono_da_carteira", motivo: "sem_telefone" });
  });

  it("the conversation with the AI (`assignee_kind = 'agent'`) is not people: you do not receive a warning", () => {
    const r = resolveNoticeDestination({
      config: CONFIG_RESPONSIBLE,
      conversa: { assigned_to_user_id: CONVERSATION, assignee_kind: "agent" },
      negocio: DEAL_OF_VENDEDOR,
      contato: null,
      whatsapps: withResponsible({
        [CONVERSATION]: "+5531988881111",
        [VENDEDOR_OF_DEAL]: "+5531988882222",
      }),
    });
    expect(r.origem).toBe("responsavel_do_negocio");
    expect(r.telefone).toBe("+5531988882222");
  });
});

describe("resolveDestinoDoAviso — the number is NEVER empty (#3803)", () => {
  it("everything null: there is still a phone, and it is the company's", () => {
    const r = resolveNoticeDestination({
      config: CONFIG_RESPONSIBLE,
      conversa: null,
      negocio: null,
      contato: null,
      whatsapps: new Map(),
    });
    expect(r.telefone).not.toBe("");
    expect(r.telefone).not.toBeNull();
    expect(r.telefone).toBe(NUMBER_OF_COMPANY);
  });

  it("everything undefined, the way a payload from another version arrives", () => {
    const r = resolveNoticeDestination({
      config: CONFIG_RESPONSIBLE,
      conversa: undefined,
      negocio: undefined,
      contato: undefined,
      whatsapps: new Map(),
    });
    expect(r.telefone).toBe(NUMBER_OF_COMPANY);
    expect(r.origem).toBe("numero_da_empresa");
  });

  it("configuration without any number: returns `null` and `sem_destino`, never empty string", () => {
    const r = resolveNoticeDestination({
      config: { destino_modo: "responsavel", telefone_destino: "   " },
      conversa: null,
      negocio: null,
      contato: null,
      whatsapps: new Map(),
    });
    expect(r.telefone).toBeNull();
    expect(r.origem).toBe("sem_destino");
  });
});
