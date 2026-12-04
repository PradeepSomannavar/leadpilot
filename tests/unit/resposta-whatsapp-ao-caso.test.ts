import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  consumirComResultado,
  consumirRespostaDoSuporteNoWhatsApp,
} from "@/lib/escalacao/resposta-whatsapp-ao-caso";
import { limparCacheDoNumeroInterno } from "@/lib/escalacao/numero-interno-de-aviso";
import { identidadeDoRemetente, parseChatId, type WahaPayload } from "@/lib/waha/ingest";

const ORG = "11111111-1111-4111-8111-111111111111";
const SESSION = "22222222-2222-4222-8222-222222222222";
const SESSION_OF_SALES = "33333333-3333-4333-8333-333333333333";
const PHONE = "+5531998966398";
const CASE = "02920000-5555-4000-8000-000000000001";

const mocks = vi.hoisted(() => ({
  send: vi.fn(async () => ({ externalId: "sent-ack" })),
  decide: vi.fn(async () => ({ liberado: true as const })),
  register: vi.fn(async () => undefined),
  config: vi.fn(async () => true),
  resolve: vi.fn(async () => ({ to: PHONE })),
  audit: vi.fn(async () => undefined),
}));

vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));

vi.mock("@/lib/escalacao/aviso-ao-suporte.handler", () => ({
  criarTransporteDoAviso: async () => ({
    configurado: mocks.config,
    resolveDestino: mocks.resolve,
    envia: mocks.send,
  }),
}));
vi.mock("@/lib/agent-engine/pacing/ledger-supabase", () => ({
  createChannelPacing: async () => ({ decide: mocks.decide, registraEnvio: mocks.register }),
}));

function db(options: { enabled?: boolean; result?: string; error?: boolean; jid?: string } = {}) {
  const cfg = {
    telefone_destino: PHONE,
    destino_jid: options.jid ?? null,
    resposta_whatsapp_habilitada: options.enabled ?? true,
    channel_session_id: SESSION,
  };
  const rpc = vi.fn(async (...args: unknown[]) => ({
    data: options.result ?? "accepted",
    error: options.error ? { message: "db failed" } : null,
  }));
  const from = vi.fn((table: string) => {
    const resolvedCfg = table === "config_aviso_de_caso"
      ? { ...cfg, resposta_whatsapp_habilitada: options.enabled ?? true }
      : null;
    const builder: Record<string, unknown> = {};
    builder.select = () => builder;
    builder.eq = () => builder;
    builder.maybeSingle = async () => ({
      data: resolvedCfg,
      error: null,
    });
    builder.update = () => builder;
    builder.then = (resolve: (x: unknown) => unknown) => resolve({ error: null });
    return builder;
  });
  return { rpc, from, db: { rpc, from } as never };
}

function entry(text: string | null, externalId = "msg-1") {
  return {
    organizationId: ORG,
    channelSessionId: SESSION,
    identidade: { kind: "phone", phone: PHONE, lid: null },
    direction: "inbound" as const,
    texto: text,
    externalId,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  limparCacheDoNumeroInterno();
  mocks.decide.mockResolvedValue({ liberado: true });
});

describe("command confirmations via WhatsApp", () => {
  it("responds to the accepted command and registers the sending in the same pacing", async () => {
    const { db: client } = db();
    const result = await consumirComResultado(client, entry(`RESPONDER ${CASE} Resolvido`));
    expect(result).toEqual({ consumed: true, result: "accepted" });
    expect(mocks.send).toHaveBeenCalledWith(ORG, expect.objectContaining({ id: SESSION }), { to: PHONE }, "Received. The AI will continue with the customer.");
    expect(mocks.register).toHaveBeenCalledTimes(1);
  });

  it("informs that the case does not exist or has already been answered", async () => {
    const { db: client } = db({ result: "case_unavailable" });
    await consumirComResultado(client, entry(`RESPONDER ${CASE} Resolvido`));
    expect(mocks.send).toHaveBeenCalledWith(ORG, expect.objectContaining({ id: SESSION }), { to: PHONE }, "Couldn't do it: this case was already answered or doesn't exist.");
  });

  it("warns about invalid command format, without responding to common messages", async () => {
    const { db: client } = db();
    await consumirComResultado(client, entry("RESPONDER"));
    expect(mocks.send).toHaveBeenCalledWith(ORG, expect.objectContaining({ id: SESSION }), { to: PHONE }, expect.stringContaining("Formato:"));
    vi.clearAllMocks();
    await consumirComResultado(client, entry("bom dia"));
    expect(mocks.send).not.toHaveBeenCalled();
    expect((client as unknown as { rpc: ReturnType<typeof vi.fn> }).rpc.mock.calls.map((call: unknown[]) => call[0]))
      .not.toContain("fn_responder_caso_por_whatsapp");
  });

  it("does not send duplicate receipt even when opt-in is turned off", async () => {
    const duplicate = db({ result: "duplicate" });
    await consumirComResultado(duplicate.db, entry(`RESPONDER ${CASE} Resolvido`));
    expect(mocks.send).not.toHaveBeenCalled();
    const disabled = db({ enabled: false });
    limparCacheDoNumeroInterno();
    disabled.from.mockImplementation(((table: string) => {
      const builder: Record<string, unknown> = {};
      builder.select = () => builder;
      builder.eq = () => builder;
      builder.maybeSingle = async () => ({
        data: table === "config_aviso_de_caso"
          ? { telefone_destino: PHONE, destino_jid: null, resposta_whatsapp_habilitada: false, channel_session_id: SESSION }
          : null,
        error: null,
      });
      builder.update = () => builder;
      builder.then = (resolve: (x: unknown) => unknown) => resolve({ error: null });
      return builder;
    }) as never);
    await consumirComResultado(disabled.db, entry(`RESPONDER ${CASE} Resolvido`));
    expect((disabled.rpc as ReturnType<typeof vi.fn>).mock.calls.map((call: unknown[]) => call[0]))
      .not.toContain("fn_responder_caso_por_whatsapp");
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("failure to send confirmation does not drop ingestion", async () => {
    mocks.send.mockRejectedValueOnce(new Error("transport unavailable"));
    const { db: client } = db();
    await expect(consumirComResultado(client, entry(`RESPONDER ${CASE} Resolvido`)))
      .resolves.toEqual({ consumed: true, result: "accepted" });
  });

  it("the public function consumes messages from the internal number without opening a conversation", async () => {
    const { db: client } = db({ result: "unauthorized" });
    await expect(consumirRespostaDoSuporteNoWhatsApp(client, entry("mensagem comum")))
      .resolves.toBe(true);
    expect((client as unknown as { rpc: ReturnType<typeof vi.fn> }).rpc.mock.calls.map((call: unknown[]) => call[0]))
      .not.toContain("fn_responder_caso_por_whatsapp");
  });

  it("RPC failure is registered, does not drop the webhook or create support conversation", async () => {
    const { db: client } = db({ error: true });
    await expect(consumirRespostaDoSuporteNoWhatsApp(
      client,
      entry(`RESPONDER ${CASE} Resolvido`),
    )).resolves.toBe(true);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("the accepted one goes to the audit without user and with the origin; the duplicate does not", async () => {
    const { db: client } = db();
    await consumirComResultado(client, entry(`PERGUNTAR ${CASE} Qual o pedido?`));
    expect(mocks.audit).toHaveBeenCalledTimes(1);
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({
      action: "ai.case_replied",
      actorUserId: null,
      organizationId: ORG,
      resourceType: "agent_case",
      resourceId: CASE,
      metadata: expect.objectContaining({ case_action: "need_lead_info", source: "whatsapp" }),
    }));
    vi.clearAllMocks();
    limparCacheDoNumeroInterno();
    await consumirComResultado(db({ result: "duplicate" }).db, entry(`RESPONDER ${CASE} Resolvido`, "msg-2"));
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  function payloadLid(body: string, remoteJidAlt = "5531998966398@s.whatsapp.net"): WahaPayload {
    return {
      id: "false_100000000000777@lid_3A60443E83484256AF03",
      from: "100000000000777@lid",
      fromMe: false,
      body,
      timestamp: 1_760_000_000,
      _data: {
        key: {
          id: "3A60443E83484256AF03",
          fromMe: false,
          remoteJid: "100000000000777@lid",
          remoteJidAlt,
          addressingMode: "lid",
        },
      },
    };
  }
  const identityOf = (p: WahaPayload) => identidadeDoRemetente(p, parseChatId(p.from ?? ""));

  it("number in privacy mode (@lid) responds to remoteJidAlt's phone", async () => {
    const lid = db({ jid: "5531998966398@c.us" });
    const p = payloadLid(`RESPONDER ${CASE} Resolvido`);
    const result = await consumirComResultado(lid.db, {
      ...entry(p.body ?? null, p.id ?? ""),
      identidade: identityOf(p),
    });
    expect(result).toEqual({ consumed: true, result: "accepted" });
    expect(lid.rpc).toHaveBeenCalledWith(
      "fn_responder_caso_por_whatsapp",
      expect.objectContaining({ p_phone_variants: expect.arrayContaining([PHONE]) }),
    );
  });

  it("@lid of OTHER phone is not the number of warnings: follows the client path", async () => {
    const lid = db({ jid: "5531998966398@c.us" });
    const p = payloadLid(`RESPONDER ${CASE} Resolvido`, "5511900000001@s.whatsapp.net");
    await expect(consumirRespostaDoSuporteNoWhatsApp(lid.db, {
      ...entry(p.body ?? null, p.id ?? ""),
      identidade: identityOf(p),
    })).resolves.toBe(false);
    expect(lid.rpc).not.toHaveBeenCalled();
  });

  it("@lid common message still counts as ignored", async () => {
    const lid = db({ jid: "5531998966398@c.us" });
    const p = payloadLid("bom dia");
    const result = await consumirComResultado(lid.db, {
      ...entry(p.body ?? null, p.id ?? ""),
      identidade: identityOf(p),
    });
    expect(result).toEqual({ consumed: true, result: null });
    const calls = lid.rpc.mock.calls.map((c: unknown[]) => c[0]);
    expect(calls).toContain("fn_contar_mensagem_ignorada");
    expect(calls).not.toContain("fn_responder_caso_por_whatsapp");
  });

  it("command that arrives through the SALES connection is not interpreted or responded to", async () => {
    for (const textLocal of ["RESPONDER esse aqui", `RESPONDER ${CASE} Resolvido`]) {
      vi.clearAllMocks();
      limparCacheDoNumeroInterno();
      const sales = db();
      const result = await consumirComResultado(sales.db, {
        ...entry(textLocal),
        channelSessionId: SESSION_OF_SALES,
      });

      expect(result).toEqual({ consumed: true, result: null });
      const calls = sales.rpc.mock.calls.map((c: unknown[]) => c[0]);
      expect(calls).toEqual(["fn_contar_mensagem_ignorada"]);
      expect(mocks.send).not.toHaveBeenCalled();
      expect(mocks.register).not.toHaveBeenCalled();
    }
  });
});
