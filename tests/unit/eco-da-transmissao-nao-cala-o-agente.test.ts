import { beforeEach, describe, expect, it, vi } from "vitest";

const ops: { tabela: string; op: string; payload?: unknown }[] = [];
let conversationExisting: { id: string; contact_id: string } | null = null;


function chain(table: string, op: string, payload?: unknown): Record<string, unknown> {
  const proxy: Record<string, unknown> = new Proxy(
    {},
    {
      get(t, prop) {
        if (prop === "maybeSingle" || prop === "single") {
          if (table === "conversations" && op === "select") return async () => ({ data: conversationExisting, error: null });
          if (table === "contacts" && op === "select") return async () => ({ data: null, error: null });
          return async () => ({ data: { id: "msg-1" }, error: null });
        }
        if (prop === "then") return (ok: (v: unknown) => unknown) => ok({ data: [{ id: "row-1" }], error: null });
        return () => proxy;
      },
    },
  ) as Record<string, unknown>;
  ops.push({ tabela: table, op, payload });
  return proxy;
}

const admin = {
  rpc: async (name: string) => ({
    data: name === "fn_upsert_wa_contact" ? "contact-1" : name === "fn_upsert_wa_conversation" ? "conv-1" : null,
    error: null,
  }),
  from: (table: string) => ({
    select: () => chain(table, "select"),
    insert: (payload: unknown) => chain(table, "insert", payload),
    update: (payload: unknown) => chain(table, "update", payload),
  }),
} as never;

vi.mock("@/lib/channels/zernio/credentials", async (orig) => ({
  ...(await orig<typeof import("@/lib/channels/zernio/credentials")>()),
  resolveZernioCreds: vi.fn(),
}));
vi.mock("@/lib/escalacao/atendimento-manual", async (orig) => ({
  ...(await orig<typeof import("@/lib/escalacao/atendimento-manual")>()),
  pausarIaPorAtendimentoManual: vi.fn(async () => true),
}));
vi.mock("@/lib/campanhas/transmissao", async (orig) => ({
  ...(await orig<typeof import("@/lib/campanhas/transmissao")>()),
  ecoDaTransmissao: vi.fn(),
  ligarEcoAoDestinatario: vi.fn(async () => undefined),
}));

import { ecoDaTransmissao, ligarEcoAoDestinatario, type EcoDaTransmissao } from "@/lib/campanhas/transmissao";
import { ingestZernioInbound } from "@/lib/channels/zernio/ingest";
import { parseZernioInbound } from "@/lib/channels/zernio/webhook";
import { pausarIaPorAtendimentoManual } from "@/lib/escalacao/atendimento-manual";

const ENTRY = { organizationId: "org-1", channelSessionId: "sess-1" };


const output = (message: Record<string, unknown> = {}) => ({
  id: "evt_1",
  event: "message.sent",
  account: { id: "acc_1" },
  conversation: { participantId: "5511912345678" },
  message: {
    id: "m_1",
    conversationId: "6ad297966c6c507b49d606a1",
    platform: "whatsapp",
    platformMessageId: "wamid.HBgMNTk1OTgyNDYxMDE3",
    direction: "outgoing",
    text: "[Template: recordatorio_pedido_web]",
    attachments: [],
    sender: { id: "acc_1", name: "Loja Exemplo" },
    sentAt: "2026-10-16T21:31:04.508Z",
    sentVia: "broadcast",
    broadcastId: "6ad297966c6c507b49d6069a",
    ...message,
  },
});

const ECHO: EcoDaTransmissao = {
  campanhaId: "camp-1",
  destinatarioId: "dest-1",
  corpo: "Olá! 👋 Aqui é da Loja Exemplo, sobre o seu pedido da Cafeteira Elétrica.",
  modelo: "recordatorio_pedido_web",
  idioma: "pt_BR",
  versaoDoConteudo: 3,
  transmissaoId: "6ad297966c6c507b49d6069a",
};

function insertOfMessage(): Record<string, unknown> {
  return ops.find((o) => o.tabela === "messages" && o.op === "insert")?.payload as Record<string, unknown>;
}

beforeEach(() => {
  ops.length = 0;
  conversationExisting = null;
  vi.mocked(ecoDaTransmissao).mockReset();
  vi.mocked(ligarEcoAoDestinatario).mockClear();
  vi.mocked(pausarIaPorAtendimentoManual).mockClear();
});

describe("the exit notice says where she came from", () => {
  it("reads `sentVia` and `broadcastId` from output", () => {
    const m = parseZernioInbound(output());
    expect(m?.direction).toBe("outbound");
    expect(m?.sentVia).toBe("broadcast");
    expect(m?.broadcastId).toBe("6ad297966c6c507b49d6069a");
  });

  it("at the entrance, both are left out — no transmission produces a message from the client", () => {
    const m = parseZernioInbound({
      ...output({ direction: "incoming", sender: { phoneNumber: "+5511912345678" } }),
      event: "message.received",
    });
    expect(m?.direction).toBe("inbound");
    expect(m?.sentVia).toBeUndefined();
    expect(m?.broadcastId).toBeUndefined();
  });
});

describe("the echo of a campaign broadcast", () => {
  it("⭐ is created with the template text, as the campaign message, and connects to the recipient", async () => {
    vi.mocked(ecoDaTransmissao).mockResolvedValue(ECHO);
    const r = await ingestZernioInbound(admin, { ...ENTRY, payload: output() });

    expect(r.status).toBe("ingested");
    expect(vi.mocked(ecoDaTransmissao)).toHaveBeenCalledWith(admin, {
      organizationId: "org-1",
      transmissaoId: "6ad297966c6c507b49d6069a",
      contactId: "contact-1",

      telefone: "+5511912345678",
    });
    const ins = insertOfMessage();
    expect(ins.body).toBe(ECHO.corpo);
    expect(ins.type).toBe("template");
    expect(ins.template_name).toBe("recordatorio_pedido_web");
    expect(ins.sent_via).toBe("automation");
    expect(ins.metadata).toMatchObject({
      source: "campaign",
      campaign_id: "camp-1",
      campaign_recipient_id: "dest-1",
      provider_broadcast_id: "6ad297966c6c507b49d6069a",
    });
    expect(vi.mocked(ligarEcoAoDestinatario)).toHaveBeenCalledWith(admin, ECHO, {
      id: "msg-1",
      conversationId: "conv-1",
      enviadaEm: "2026-10-16T21:31:04.508Z",
    });
  });

  it("⭐ does not silence the agent — the transmission is not a person responding on a cell phone", async () => {
    vi.mocked(ecoDaTransmissao).mockResolvedValue(ECHO);
    await ingestZernioInbound(admin, { ...ENTRY, payload: output() });
    expect(vi.mocked(pausarIaPorAtendimentoManual)).not.toHaveBeenCalled();
  });

  it("in the conversation already associated with the thread, the echo also connects to the recipient", async () => {
    conversationExisting = { id: "conv-antiga", contact_id: "contact-antigo" };
    vi.mocked(ecoDaTransmissao).mockResolvedValue(ECHO);
    await ingestZernioInbound(admin, { ...ENTRY, payload: output() });
    expect(vi.mocked(ecoDaTransmissao)).toHaveBeenCalledWith(admin, expect.objectContaining({ contactId: "contact-antigo" }));
    expect(vi.mocked(ligarEcoAoDestinatario)).toHaveBeenCalledWith(
      admin,
      ECHO,
      expect.objectContaining({ conversationId: "conv-antiga" }),
    );
    expect(vi.mocked(pausarIaPorAtendimentoManual)).not.toHaveBeenCalled();
  });
});

describe("broadcast that is not from any campaign (created in the provider panel)", () => {
  it("keeps the text that came and also doesn't silence the agent", async () => {
    vi.mocked(ecoDaTransmissao).mockResolvedValue(null);
    await ingestZernioInbound(admin, { ...ENTRY, payload: output() });
    const ins = insertOfMessage();
    expect(ins.body).toBe("[Template: recordatorio_pedido_web]");
    expect(ins.sent_via).toBe("external_device");
    expect(vi.mocked(ligarEcoAoDestinatario)).not.toHaveBeenCalled();
    expect(vi.mocked(pausarIaPorAtendimentoManual)).not.toHaveBeenCalled();
  });
});

describe("control: the common output done from outside the CRM", () => {
  it("continues to keep the agent silent — whoever responded on the cell phone is answering the phone", async () => {
    await ingestZernioInbound(admin, {
      ...ENTRY,
      payload: output({ sentVia: null, broadcastId: null, text: "te paso el precio" }),
    });
    expect(vi.mocked(ecoDaTransmissao)).not.toHaveBeenCalled();
    expect(vi.mocked(pausarIaPorAtendimentoManual)).toHaveBeenCalledTimes(1);
    expect(insertOfMessage().body).toBe("te paso el precio");
  });
});
