import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/channels/pos-entrada", () => ({ aplicarEfeitosPosEntrada: vi.fn() }));
vi.mock("@/lib/dev/kick-local-pipeline", () => ({ acelerarPipelineDeEventos: vi.fn() }));
vi.mock("@/lib/escalacao/atendimento-manual", () => ({ pausarIaPorAtendimentoManual: vi.fn() }));
vi.mock("@/lib/leads/atribuicao-de-anuncio", () => ({ estamparAtribuicaoDoContato: vi.fn() }));
vi.mock("@/lib/plataformas-de-anuncio/google/atribuicao", () => ({ extrairEEstamparAtribuicaoGoogle: vi.fn() }));

import { audit } from "@/lib/audit";
import { aplicarEfeitosPosEntrada } from "@/lib/channels/pos-entrada";
import { acelerarPipelineDeEventos } from "@/lib/dev/kick-local-pipeline";
import { pausarIaPorAtendimentoManual } from "@/lib/escalacao/atendimento-manual";
import { estamparAtribuicaoDoContato } from "@/lib/leads/atribuicao-de-anuncio";
import { extrairEEstamparAtribuicaoGoogle } from "@/lib/plataformas-de-anuncio/google/atribuicao";
import {
  dispatchWahaEvent,
  mencoesDoGrupo,
  remetenteDoGrupo,
  type WahaEnvelope,
  type WahaPayload,
} from "@/lib/waha/ingest";

const ORG = "org-1";
const SESSION = { id: "sessao-1", organization_id: ORG };
const GROUP = "120363000000000000@g.us";

interface Database {
  admin: unknown;
  inserts: Array<{ tabela: string; linha: Record<string, unknown> }>;
  updates: Array<{ tabela: string; linha: Record<string, unknown> }>;
  rpcs: Array<{ fn: string; args: Record<string, unknown> }>;
  consultas: string[];
}

function database(cfg: {
  ligado?: { contact_id: string | null; conversation_id: string | null } | null;
  externosJaGravados?: string[];
  contatos?: Array<{ name: string | null; display_name: string | null; phone_number: string | null; wa_lid: string | null }>;
} = {}): Database {
  const inserts: Database["inserts"] = [];
  const updates: Database["updates"] = [];
  const rpcs: Database["rpcs"] = [];
  const queries: Database["consultas"] = [];
  const from = (table: string) => {
    const filters = new Map<string, unknown>();
    let op = "select";
    const response = async () => {
      if (op === "insert") return { data: { id: `${table}-novo` }, error: null };
      queries.push(table);
      if (table === "channel_session_groups" && op === "select") {
        const matches =
          cfg.ligado &&
          filters.get("organization_id") === ORG &&
          filters.get("channel_session_id") === SESSION.id &&
          filters.get("group_chat_id") === GROUP &&
          filters.get("enabled") === true;
        return { data: matches ? { id: "g1", subject: "Clientes VIP", ...cfg.ligado } : null, error: null };
      }
      if (table === "messages" && op === "select") {
        const ids = (filters.get("external_id") as string[] | undefined) ?? [];
        const found = ids.find((i) => cfg.externosJaGravados?.includes(i));
        return { data: found ? { id: "ja" } : null, error: null };
      }
      if (table === "contacts" && op === "select") {
        const byLid = filters.get("wa_lid") as string[] | undefined;
        const byPhone = filters.get("phone_number") as string[] | undefined;
        const rows = (cfg.contatos ?? []).filter(
          (c) =>
            (byLid && c.wa_lid !== null && byLid.includes(c.wa_lid)) ||
            (byPhone && c.phone_number !== null && byPhone.includes(c.phone_number)),
        );
        return { data: rows, error: null };
      }
      return { data: null, error: null };
    };
    const q = {
      select: () => q,
      insert: (row: Record<string, unknown>) => { op = "insert"; inserts.push({ tabela: table, linha: row }); return q; },
      update: (rowLocal: Record<string, unknown>) => { op = "update"; updates.push({ tabela: table, linha: rowLocal }); return q; },
      eq: (c: string, v: unknown) => { filters.set(c, v); return q; },
      in: (c: string, v: unknown) => { filters.set(c, v); return q; },
      is: () => q,
      gte: () => q,
      limit: () => q,
      order: () => q,
      single: response,
      maybeSingle: response,
      then: (ok: (v: unknown) => unknown) => response().then(ok),
    };
    return q;
  };
  const admin = {
    from,
    rpc: async (fn: string, args: Record<string, unknown>) => {
      rpcs.push({ fn, args });
      return { data: null, error: null };
    },
  };
  return { admin, inserts, updates, rpcs, consultas: queries };
}

function envelope(payload: WahaPayload): WahaEnvelope {
  return { event: "message.any", session: "default", payload };
}

const RECEIVED: WahaPayload = {
  id: `false_${GROUP}_3EB0AAA_100000000000001@lid`,
  from: GROUP,
  fromMe: false,
  body: "bom dia, grupo",
  participant: "100000000000001@lid",
  _data: { pushName: "Maria", key: { participantAlt: "5521999990000@s.whatsapp.net" } },
};

const OF_MOBILE: WahaPayload = {
  id: `true_${GROUP}_3EB0BBB`,
  from: GROUP,
  fromMe: true,
  body: "respondi pelo celular",
  _data: { pushName: "Store", key: {} },
};

const effectsOfConversationIndividual = [
  aplicarEfeitosPosEntrada,
  acelerarPipelineDeEventos,
  pausarIaPorAtendimentoManual,
  estamparAtribuicaoDoContato,
  extrairEEstamparAtribuicaoGoogle,
  audit,
];

beforeEach(() => vi.clearAllMocks());

describe("DISABLED group writes nothing as before the feature", () => {
  it.each([
    ["recebida", RECEIVED],
    ["enviada pelo celular", OF_MOBILE],
  ])("Message %s writes nothing", async (_, payload) => {
    const b = database({ ligado: null });
    await dispatchWahaEvent(b.admin as never, SESSION as never, envelope(payload), "req-1");
    expect(b.inserts).toEqual([]);
    expect(b.updates).toEqual([]);
    expect(b.rpcs).toEqual([]);
  });
});

describe("ENABLED groups save sender metadata without individual-conversation effects", () => {
  it("Inbound creates GROUP contact/conversation, saves group_sender and stamps conversation", async () => {
    const b = database({ ligado: { contact_id: null, conversation_id: null } });
    await dispatchWahaEvent(b.admin as never, SESSION as never, envelope(RECEIVED), "req-1");

    expect(b.inserts.map((i) => i.tabela)).toEqual(["contacts", "conversations", "messages"]);
    expect(b.inserts[0]!.linha).toMatchObject({ kind: "whatsapp_group", name: "Clientes VIP" });
    expect(b.inserts[1]!.linha).toMatchObject({ is_group: true, group_chat_id: GROUP });
    expect(b.inserts[2]!.linha).toMatchObject({
      organization_id: ORG,
      direction: "inbound",
      external_id: RECEIVED.id,
      body: "bom dia, grupo",
      metadata: { group_sender: { name: "Maria", phone: "+5521999990000", lid: "100000000000001" } },
    });
    expect(b.rpcs.map((r) => r.fn)).toEqual(["fn_mark_conversation_message"]);
    expect(b.rpcs.some((r) => r.fn === "fn_upsert_wa_contact")).toBe(false);
    for (const effect of effectsOfConversationIndividual) expect(effect).not.toHaveBeenCalled();
  });

  it("Mobile outbound has no sender and does not pause AI", async () => {
    const b = database({ ligado: { contact_id: "c-g", conversation_id: "v-g" } });
    await dispatchWahaEvent(b.admin as never, SESSION as never, envelope(OF_MOBILE), "req-1");

    const msg = b.inserts.find((i) => i.tabela === "messages")!.linha;
    expect(msg).toMatchObject({ direction: "outbound", conversation_id: "v-g", contact_id: "c-g", sent_via: "external_device" });
    expect((msg.metadata as Record<string, unknown>).group_sender).toBeUndefined();
    for (const effectLocal of effectsOfConversationIndividual) expect(effectLocal).not.toHaveBeenCalled();
  });

  it("An inbox-reply echo with an already stored ID is not inserted again", async () => {
    const b = database({ ligado: { contact_id: "c-g", conversation_id: "v-g" }, externosJaGravados: ["3EB0BBB"] });
    await dispatchWahaEvent(b.admin as never, SESSION as never, envelope(OF_MOBILE), "req-1");
    expect(b.inserts).toEqual([]);
  });

  it("Four-segment IDs with participants still find the group through from", async () => {
    const b = database({ ligado: { contact_id: "c-g", conversation_id: "v-g" } });
    await dispatchWahaEvent(
      b.admin as never,
      SESSION as never,
      envelope({ ...OF_MOBILE, id: `true_${GROUP}_4CC5EDD64BC22EBA_9999@lid` }),
      "req-1",
    );
    expect(b.inserts.find((i) => i.tabela === "messages")?.linha).toMatchObject({ direction: "outbound" });
  });

  it("An enabled group on ANOTHER number does not enable this number", async () => {
    const b = database({ ligado: { contact_id: "c-g", conversation_id: "v-g" } });
    await dispatchWahaEvent(b.admin as never, { id: "sessao-2", organization_id: ORG } as never, envelope(RECEIVED), "req-1");
    expect(b.inserts).toEqual([]);
  });
});

describe("Group sender comes from author, never from", () => {
  it("Author @lid with participantAlt yields lid and real phone", () => {
    expect(remetenteDoGrupo(RECEIVED)).toEqual({ name: "Maria", phone: "+5521999990000", lid: "100000000000001" });
  });

  it("Phone authors supply their own phone", () => {
    expect(remetenteDoGrupo({ from: GROUP, author: "5521999990000@c.us", _data: { notifyName: "João" } })).toEqual({
      name: "João",
      phone: "+5521999990000",
      lid: null,
    });
  });

  it("Reads Baileys _data.key.participant authors too", () => {
    expect(remetenteDoGrupo({ from: GROUP, _data: { key: { participant: "100000000000001@lid" } } })).toEqual({
      name: null,
      phone: null,
      lid: "100000000000001",
    });
  });

  it("Never uses group from as sender", () => {
    expect(remetenteDoGrupo({ from: GROUP })).toBeNull();
  });

  it("@lid authors with :4 device suffix retain lid", () => {
    expect(remetenteDoGrupo({ from: GROUP, author: "123456:4@lid", _data: { pushName: "Zé" } })).toEqual({
      name: "Zé",
      phone: null,
      lid: "123456",
    });
  });

  it("Phone authors with :12 device suffix retain number", () => {
    expect(
      remetenteDoGrupo({ from: GROUP, author: "5511999990000:12@s.whatsapp.net", _data: { pushName: "Ana" } }),
    ).toEqual({
      name: "Ana",
      phone: "+5511999990000",
      lid: null,
    });
  });

  it("Unknown shapes never throw; wrong types, garbage and huge names retain safely storable data", () => {
    const r = remetenteDoGrupo({
      from: GROUP,
      participant: 42 as never,
      author: "lixo@c.us",
      _data: { pushName: "x".repeat(500), key: { participantAlt: "abc@s.whatsapp.net" } },
    });
    expect(r).toEqual({ name: "x".repeat(200), phone: null, lid: null });
  });
});

const MENTIONING: WahaPayload = {
  id: `false_${GROUP}_3EB0CCC_100000000000001@lid`,
  from: GROUP,
  fromMe: false,
  body: "oi @75235009282237, pode vir?",
  participant: "100000000000001@lid",
  _data: {
    pushName: "Maria",
    key: { participantAlt: "5521999990000@s.whatsapp.net" },
    message: {
      extendedTextMessage: {
        text: "oi @75235009282237, pode vir?",
        contextInfo: { mentionedJid: ["75235009282237@lid"] },
      },
    },
  },
};

const MARIA_IN_CRM = {
  name: null,
  display_name: "Maria Exemplo",
  phone_number: "+5511999990000",
  wa_lid: "75235009282237",
};

describe("#3566 — group mentions save the list WITHOUT rewriting text", () => {
  it("Saves metadata.mentions with contact name while body retains @lid", async () => {
    const b = database({ ligado: { contact_id: "c-g", conversation_id: "v-g" }, contatos: [MARIA_IN_CRM] });
    await dispatchWahaEvent(b.admin as never, SESSION as never, envelope(MENTIONING), "req-1");

    const msg = b.inserts.find((i) => i.tabela === "messages")!.linha;
    expect(msg.body).toBe("oi @75235009282237, pode vir?");
    expect((msg.metadata as Record<string, unknown>).mentions).toEqual([
      { lid: "75235009282237", phone: null, name: "Maria Exemplo" },
    ]);
  });

  it("Mentions outside CRM have no name and display the number as before", async () => {
    const b = database({ ligado: { contact_id: "c-g", conversation_id: "v-g" }, contatos: [] });
    await dispatchWahaEvent(b.admin as never, SESSION as never, envelope(MENTIONING), "req-1");

    expect((b.inserts.find((i) => i.tabela === "messages")!.linha.metadata as Record<string, unknown>).mentions).toEqual([
      { lid: "75235009282237", phone: null, name: null },
    ]);
  });

  it("NUMBER mentions find contacts through both ninth-digit spellings", async () => {
    const b = database({
      ligado: { contact_id: "c-g", conversation_id: "v-g" },
      contatos: [MARIA_IN_CRM],
    });
    await dispatchWahaEvent(
      b.admin as never,
      SESSION as never,
      envelope({
        ...MENTIONING,
        body: "oi @5511988887777",
        _data: {
          ...MENTIONING._data,
          message: { extendedTextMessage: { contextInfo: { mentionedJid: ["5511988887777@s.whatsapp.net"] } } },
        },
      }),
      "req-1",
    );
    const mentionsLocal = (b.inserts.find((i) => i.tabela === "messages")!.linha.metadata as Record<string, unknown>)
      .mentions as Array<Record<string, unknown>>;
    expect(mentionsLocal[0]).toMatchObject({ phone: "+5511988887777", lid: null });
  });

  it("CONTROL: messages without mentions gain no key or contact-read cost", async () => {
    const b = database({ ligado: { contact_id: "c-g", conversation_id: "v-g" } });
    await dispatchWahaEvent(b.admin as never, SESSION as never, envelope(RECEIVED), "req-1");

    const metadata = b.inserts.find((i) => i.tabela === "messages")!.linha.metadata as Record<string, unknown>;
    expect(Object.keys(metadata)).toEqual(["raw_type", "group_sender"]);
    expect(metadata.mentions).toBeUndefined();
    expect(b.consultas).not.toContain("contacts");
  });
});

describe("Group mentions share the sender JID reader", () => {
  it("Reads mentionedJid from Baileys contextInfo", () => {
    expect(mencoesDoGrupo(MENTIONING)).toEqual([{ name: null, phone: null, lid: "75235009282237" }]);
  });

  it("Device suffixes, wrong item types, unknown JIDs and duplicates never pollute the list", () => {
    expect(
      mencoesDoGrupo({
        from: GROUP,
        _data: {
          message: {
            extendedTextMessage: {
              contextInfo: {
                mentionedJid: ["75235009282237:4@lid", "75235009282237@lid", 42, "lixo@lid", "99887766554433@lid"],
              },
            },
          },
        },
      }),
    ).toEqual([
      { name: null, phone: null, lid: "75235009282237" },
      { name: null, phone: null, lid: "99887766554433" },
    ]);
  });

  it("Missing contextInfo/list/mentions returns empty without throwing", () => {
    expect(mencoesDoGrupo({ from: GROUP })).toEqual([]);
    expect(mencoesDoGrupo({ from: GROUP, _data: { message: { extendedTextMessage: {} } } })).toEqual([]);
    expect(mencoesDoGrupo({ from: GROUP, _data: { message: { contextInfo: { mentionedJid: "x" } } } })).toEqual([]);
    expect(mencoesDoGrupo({ from: GROUP, participant: "100000000000001@lid" })).toEqual([]);
  });
});
