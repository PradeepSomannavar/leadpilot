import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { dispatchWahaEvent, parseChatId, type WahaEnvelope, type WahaPayload } from "@/lib/waha/ingest";

interface Duplo {
  admin: unknown;
  rpcs: Array<{ fn: string; args: Record<string, unknown> }>;
  messages: Array<Record<string, unknown>>;
}

function bancoDeMentira(): Duplo {
  const rpcs: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const messages: Array<Record<string, unknown>> = [];
  const consulta = () => {
    const q = {
      eq: () => q,
      in: () => q,
      limit: () => q,
      maybeSingle: async () => ({ data: null, error: null }),
    };
    return q;
  };
  const admin = {
    from: () => ({
      select: () => consulta(),
      insert: (linha: Record<string, unknown>) => ({
        select: () => ({
          maybeSingle: async () => {
            messages.push(linha);
            return { data: { id: `msg-${messages.length}` }, error: null };
          },
        }),
      }),
    }),
    rpc: async (fn: string, args: Record<string, unknown>) => {
      rpcs.push({ fn, args });
      if (fn === "fn_upsert_wa_contact") return { data: "contato-1", error: null };
      if (fn === "fn_upsert_wa_conversation") return { data: "conversa-1", error: null };
      return { data: null, error: null };
    },
  };
  return { admin, rpcs, messages };
}

const SESSION = { id: "sessao-1", organization_id: "org-1" };

function inbound(from: string): WahaEnvelope {
  const payload: WahaPayload = { id: `false_${from}_3EB0ABC`, from, fromMe: false, body: "oi" };
  return { event: "message.any", session: "default", payload };
}

describe("parseChatId separa desconhecido de grupo", () => {
  it("os formatos que sabemos ler continuam iguais", async () => {
    // Guarda de vacuidade: sem isto, um parseChatId que devolvesse "unknown"
    // para tudo passaria nos casos abaixo.
    expect(parseChatId("5511999999999@c.us")).toEqual({ kind: "phone", phone: "+5511999999999", lid: null });
    expect(parseChatId("250302204792918@lid")).toEqual({ kind: "lid", phone: null, lid: "250302204792918" });
    expect(parseChatId("120363000000000000@g.us")).toEqual({ kind: "group", phone: null, lid: null });
    expect(parseChatId("5511999999999@s.whatsapp.net")).toEqual({
      kind: "phone",
      phone: "+5511999999999",
      lid: null,
    });
  });

  it("sufixo que não conhecemos NÃO é grupo", async () => {
    // O WhatsApp já usa os dois em produção; nenhum é grupo.
    expect(parseChatId("11111111111@newsletter").kind).toBe("unknown");
    expect(parseChatId("status@broadcast").kind).toBe("unknown");
    // E o caso que originou o #108: string vazia não é grupo, é ausência de dado.
    expect(parseChatId("").kind).toBe("unknown");
  });
});

describe("parseChatId valida o telefone antes do banco (#3519)", () => {
  it.each(["@c.us", "@s.whatsapp.net"])("recusa telefones inválidos em %s", (sufixo) => {
    for (const numero of ["0", "", "+", "1234567", "1234567890123456", "++5511999999999", "5511abc9999999", "5511999999999\n"]) {
      expect(parseChatId(`${numero}${sufixo}`), numero).toEqual({ kind: "unknown", phone: null, lid: null });
    }
  });

  it.each(["@c.us", "@s.whatsapp.net"])("preserva os limites válidos em %s", (sufixo) => {
    for (const numero of ["12345678", "5511999999999", "123456789012345"]) {
      for (const prefixo of ["", "+"]) {
        expect(parseChatId(`${prefixo}${numero}${sufixo}`)).toEqual({ kind: "phone", phone: `+${numero}`, lid: null });
      }
    }
  });
});

describe("o chat não reconhecido deixa rastro", () => {
  it("emite whatsapp.chat_id_not_recognized em vez de sumir calado", async () => {
    const { admin, rpcs } = bancoDeMentira();

    await dispatchWahaEvent(admin as never, SESSION as never, inbound("11111111111@newsletter"), "req-1");

    const aviso = rpcs.find(
      (c) => c.fn === "emit_event" && c.args.p_event_type === "whatsapp.chat_id_not_recognized",
    );
    expect(aviso, "o chat desconhecido foi descartado sem deixar rastro nenhum").toBeDefined();
    expect(aviso!.args.p_organization_id).toBe("org-1");
  });

  it("registra o SUFIXO, não o identificador do contato", async () => {
    const { admin, rpcs } = bancoDeMentira();

    await dispatchWahaEvent(admin as never, SESSION as never, inbound("11111111111@newsletter"), "req-1");

    const aviso = rpcs.find(
      (c) => c.fn === "emit_event" && c.args.p_event_type === "whatsapp.chat_id_not_recognized",
    )!;
    expect(JSON.stringify(aviso.args)).toContain("@newsletter");
    expect(JSON.stringify(aviso.args), "vazou o identificador do contato para o log").not.toContain(
      "11111111111",
    );
  });

  it("grupo continua descartado EM SILÊNCIO — descarte esperado não vira ruído", async () => {
    const { admin, rpcs } = bancoDeMentira();

    await dispatchWahaEvent(admin as never, SESSION as never, inbound("120363000000000000@g.us"), "req-1");

    const avisos = rpcs.filter(
      (c) => c.fn === "emit_event" && c.args.p_event_type === "whatsapp.chat_id_not_recognized",
    );
    expect(avisos).toHaveLength(0);
  });
});

describe("o chat não reconhecido NÃO vira contato", () => {
  it("nunca chama fn_upsert_wa_contact com kind fora de phone|lid", async () => {
    const { admin, rpcs, messages } = bancoDeMentira();

    for (const chat of ["11111111111@newsletter", "status@broadcast", "120363000000000000@g.us", "0@s.whatsapp.net", "0@c.us"]) {
      await dispatchWahaEvent(admin as never, SESSION as never, inbound(chat), "req-1");
    }

    const kinds = rpcs.filter((c) => c.fn === "fn_upsert_wa_contact").map((c) => c.args.p_kind);
    expect(kinds, "vazou um kind não-endereçável para o upsert de contato").toEqual([]);
    expect(messages, "chat não endereçável não vira mensagem").toHaveLength(0);
  });

  it("controle: chat endereçável continua virando contato", async () => {
    const { admin, rpcs, messages } = bancoDeMentira();

    await dispatchWahaEvent(admin as never, SESSION as never, inbound("5511999999999@c.us"), "req-1");

    const kinds = rpcs.filter((c) => c.fn === "fn_upsert_wa_contact").map((c) => c.args.p_kind);
    expect(kinds).toEqual(["phone"]);
    expect(messages).toHaveLength(1);
  });
});
