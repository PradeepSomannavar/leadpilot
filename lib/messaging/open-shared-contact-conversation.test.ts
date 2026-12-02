import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { PROVIDERS_DE_MENSAGEM, PROVIDERS_DE_TELEFONE } from "@/lib/channels/capabilities";

import { openSharedContactConversation } from "./open-shared-contact-conversation";

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "99999999-9999-4999-8999-999999999999";
const CONTACT = "22222222-2222-4222-8222-222222222222";
const CONVERSATION = "33333333-3333-4333-8333-333333333333";
const PHONE = "5532999990000";


const PROVIDER_THAT_DIALS = PROVIDERS_DE_TELEFONE[0];
const PROVIDER_SOCIAL = PROVIDERS_DE_MENSAGEM.find(
  (p) => !(PROVIDERS_DE_TELEFONE as readonly string[]).includes(p),
)!;

type Row = Record<string, unknown>;

const ID_WHATSAPP = "sessao-whatsapp";
const ID_INSTAGRAM = "sessao-instagram";

const WHATSAPP: Row = {
  id: ID_WHATSAPP,
  organization_id: ORG,
  provider: PROVIDER_THAT_DIALS,
  phone_number: "+5532999990000",
  status: "WORKING",
  metadata: null,
  archived_at: null,
  created_at: "2026-06-01T00:00:00Z",
};


const INSTAGRAM: Row = {
  id: ID_INSTAGRAM,
  organization_id: ORG,
  provider: PROVIDER_SOCIAL,
  phone_number: null,
  status: "WORKING",
  metadata: null,
  archived_at: null,
  created_at: "2026-01-01T00:00:00Z",
};

function databaseOfFake(sessions: Row[]) {
  const rpcs: Array<{ nome: string; args: Record<string, unknown> }> = [];
  const reads: string[] = [];

  function table(name: string): Row[] {
    if (name === "channel_sessions") return sessions;
    if (name === "contacts") return [{ id: CONTACT, organization_id: ORG, is_personal: false }];
    return [];
  }

  const from = (name: string) => {
    reads.push(name);
    let current = [...table(name)];
    let limit: number | null = null;
    const chain = {
      select: () => chain,
      order: (column: string) => {
        current = [...current].sort((a, b) =>
          String(a[column] ?? "").localeCompare(String(b[column] ?? "")),
        );
        return chain;
      },
      eq: (c: string, v: unknown) => {
        current = current.filter((l) => l[c] === v);
        return chain;
      },
      is: (c: string, v: unknown) => {
        current = current.filter((l) => (l[c] ?? null) === v);
        return chain;
      },
      in: (c: string, vs: unknown[]) => {
        current = current.filter((l) => vs.includes(l[c]));
        return chain;
      },
      limit: (n: number) => {
        limit = n;
        return chain;
      },
      maybeSingle: async () => ({ data: (limit === null ? current : current.slice(0, limit))[0] ?? null, error: null }),
      then: (ok: (r: { data: Row[]; error: null }) => unknown) =>
        ok({ data: limit === null ? current : current.slice(0, limit), error: null }),
    };
    return chain;
  };

  const rpc = async (name: string, args: Record<string, unknown> = {}) => {
    rpcs.push({ nome: name, args });
    return {
      data: {
        organization_id: ORG,
        contact_id: CONTACT,
        conversation_id: CONVERSATION,
        service_revision: 1,
        demanda_id: null,
        demanda_revision: null,
        status: "open",
        demanda_fechada_em: null,
      },
      error: null,
    };
  };

  return { db: { from, rpc } as unknown as SupabaseClient, rpcs, leituras: reads };
}


function sessionOfBegin(rpcs: Array<{ nome: string; args: Record<string, unknown> }>): unknown {
  return rpcs.find((r) => r.nome === "fn_service_begin")?.args.p_session;
}

describe("abrir conversation: the channel é what the tela escolheu, and só if ele serve (#3483)", () => {
  it("controle positivo: the channel ESCOLHIDO and conectado é what abre the conversation", async () => {
    const { db, rpcs } = databaseOfFake([INSTAGRAM, WHATSAPP]);

    const res = await openSharedContactConversation(db, ORG, {
      contact_id: CONTACT,
      phone_number: PHONE,
      channel_session_id: ID_WHATSAPP,
    });

    expect(res).toEqual({ conversation_id: CONVERSATION, contact_id: CONTACT });
    expect(sessionOfBegin(rpcs)).toBe(ID_WHATSAPP);
  });

  it("channel disabled by the operador é recusado before of create the conversation", async () => {
    const off = { ...WHATSAPP, metadata: { disabled: true } };
    const { db, rpcs } = databaseOfFake([INSTAGRAM, off]);

    await expect(
      openSharedContactConversation(db, ORG, {
        contact_id: CONTACT,
        phone_number: PHONE,
        channel_session_id: ID_WHATSAPP,
      }),
    ).rejects.toThrow("session_unavailable");

    expect(rpcs.filter((r) => r.nome === "fn_service_begin")).toHaveLength(0);
  });

  it("channel INATIVO escolhido é recusado before of create the conversation", async () => {
    const stopped = { ...WHATSAPP, status: "STOPPED" };
    const { db, rpcs } = databaseOfFake([INSTAGRAM, stopped]);

    await expect(
      openSharedContactConversation(db, ORG, {
        contact_id: CONTACT,
        phone_number: PHONE,
        channel_session_id: ID_WHATSAPP,
      }),
    ).rejects.toThrow("session_unavailable");

    expect(rpcs.filter((r) => r.nome === "fn_service_begin")).toHaveLength(0);
  });

  it("sessãthe of OUTRA organizaçãthe continues respondendo 'nãthe encontrada'", async () => {
    const ofOther = { ...WHATSAPP, id: "sessao-da-outra", organization_id: OTHER_ORG };
    const { db, rpcs } = databaseOfFake([INSTAGRAM, ofOther]);

    await expect(
      openSharedContactConversation(db, ORG, {
        contact_id: CONTACT,
        channel_session_id: ofOther.id as string,
      }),
    ).rejects.toThrow("session_not_found");

    expect(rpcs).toHaveLength(0);
  });

  it("without channel escolhido, contact with telefone abre in the channel that disca the número", async () => {
    const { db, rpcs } = databaseOfFake([INSTAGRAM, WHATSAPP]);

    await openSharedContactConversation(db, ORG, {
      contact_id: CONTACT,
      phone_number: PHONE,
    });

    expect(sessionOfBegin(rpcs)).toBe(ID_WHATSAPP);
  });

  it("without channel escolhido, the disabled more antigo é pulado: the conversation abre in the próximo that envia (#4092)", async () => {
    const off = { ...WHATSAPP, id: "sessao-desligada", created_at: "2025-01-01T00:00:00Z", metadata: { disabled: true } };
    const { db, rpcs } = databaseOfFake([off, INSTAGRAM, WHATSAPP]);

    await openSharedContactConversation(db, ORG, {
      contact_id: CONTACT,
      phone_number: PHONE,
    });

    expect(sessionOfBegin(rpcs)).toBe(ID_WHATSAPP);
  });

  it("without channel escolhido and all desligados: the rejection continues the of before (409, nãthe 404)", async () => {
    const offA = { ...WHATSAPP, id: "sessao-desligada", metadata: { disabled: true } };
    const offB = { ...INSTAGRAM, id: "social-desligada", metadata: { disabled: true } };
    const { db, rpcs } = databaseOfFake([offA, offB]);

    await expect(
      openSharedContactConversation(db, ORG, { contact_id: CONTACT, phone_number: PHONE }),
    ).rejects.toThrow("session_unavailable");

    expect(rpcs.filter((r) => r.nome === "fn_service_begin")).toHaveLength(0);
  });

  it("abrir of novo the same contact in the same channel returns the conversation existente", async () => {
    const { db, rpcs } = databaseOfFake([INSTAGRAM, WHATSAPP]);

    const first = await openSharedContactConversation(db, ORG, {
      contact_id: CONTACT,
      phone_number: PHONE,
      channel_session_id: ID_WHATSAPP,
    });
    const second = await openSharedContactConversation(db, ORG, {
      contact_id: CONTACT,
      phone_number: PHONE,
      channel_session_id: ID_WHATSAPP,
    });

    expect(second).toEqual(first);
    expect(rpcs.filter((r) => r.nome === "fn_service_begin")).toHaveLength(2);

    // recebe sempre a mesma chave — nunca uma segunda thread.
    expect(rpcs.filter((r) => r.nome === "fn_service_begin").map((r) => [r.args.p_contact, r.args.p_session]))
      .toEqual([
        [CONTACT, ID_WHATSAPP],
        [CONTACT, ID_WHATSAPP],
      ]);
  });

  it("without channel escolhido and without telefone in the pedido, the escolha continues the of sempre", async () => {
    const { db, rpcs } = databaseOfFake([INSTAGRAM, WHATSAPP]);

    await openSharedContactConversation(db, ORG, { contact_id: CONTACT });

    expect(sessionOfBegin(rpcs)).toBe(ID_INSTAGRAM);
  });
});
