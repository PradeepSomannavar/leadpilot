import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api/types";
import { deModuloDesligado } from "@/lib/mcp/tools/catalog";
import { crmPublishWhatsappStatus as tool } from "@/lib/mcp/tools/status";
import type { McpContext } from "@/lib/mcp/types";
import type * as Ritmo from "@/lib/messaging/ritmo-do-envio-por-token";
import { bancoFalso, type Linha } from "@/tests/helpers/banco-falso-do-status";

const h = vi.hoisted(() => ({
  sendStatusImage: vi.fn(),
  decide: vi.fn(),
  registraEnvio: vi.fn(),
}));

vi.mock("@/lib/waha/client", () => ({
  getWahaClient: () => ({ sendStatusImage: h.sendStatusImage }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/messaging/ritmo-do-envio-por-token", async (original) => {
  const real = await original<typeof Ritmo>();
  const deps: Ritmo.DepsDoRitmo = {
    lerCanalDaConversa: async () => null,
    lerCanalDaSessao: async (_org, id) => ({ channelSessionId: id, provider: "waha" }),
    pacing: { decide: h.decide, registraEnvio: h.registraEnvio },
    sleep: async () => {},
    agora: () => new Date("2026-11-06T12:00:00Z"),
  };
  return { ...real, depsDoRitmo: async () => deps };
});

const ORG = "11111111-1111-4111-8111-111111111111";
const CHANNEL = "22222222-2222-4222-8222-222222222222";

const SESSION: Linha = {
  id: CHANNEL,
  provider: "waha",
  status: "WORKING",
  archived_at: null,
  waha_session_name: "loja",
  meta_phone_number_id: null,
  zernio_account_id: null,
  datafy_phone_number_id: null,
  metadata: {},
};

const RELEASED = { liberado: true };
const IN_LIMIT = {
  liberado: false,
  motivo: "teto_diario",
  liberaEm: new Date("2026-11-07T03:00:00Z"),
};

const entry = (over: Partial<Parameters<typeof tool.handler>[0]> = {}) => ({
  channel_session_id: CHANNEL,
  image_base64: "A".repeat(200),
  image_mime: "image/jpeg" as const,
  contacts: ["5515999990000"],
  idempotency_key: "run-1",
  ...over,
});

const context = (db: McpContext["supabase"]): McpContext =>
  ({ organizationId: ORG, requestId: "req-1", supabase: db }) as McpContext;

beforeEach(() => {
  vi.clearAllMocks();
  h.sendStatusImage.mockReset().mockResolvedValue({ id: { id: "ST-1" } });
  h.decide.mockReset().mockResolvedValue(RELEASED);
});

describe("crm_publish_whatsapp_status: number throttling lives inside the effect", () => {
  it("Publication counts one ledger send", async () => {
    const { db } = bancoFalso({ sessao: SESSION });

    const r = await tool.handler(entry(), context(db));

    expect(r).toMatchObject({ published: true, status_id: "ST-1", deduplicated: false });
    expect(h.registraEnvio).toHaveBeenCalledTimes(1);
  });

  it("Replay returns the receipt without throttling or counting another send", async () => {
    const { db } = bancoFalso({ sessao: SESSION });

    await tool.handler(entry(), context(db));
    const r = await tool.handler(entry(), context(db));

    expect(r).toMatchObject({ published: true, status_id: "ST-1", deduplicated: true });
    expect(h.decide).toHaveBeenCalledTimes(1);
    expect(h.registraEnvio).toHaveBeenCalledTimes(1);
    expect(h.sendStatusImage).toHaveBeenCalledTimes(1);
  });

  it("Retrying a completed publication at the number limit receives its receipt, not 429", async () => {
    const { db } = bancoFalso({ sessao: SESSION });

    await tool.handler(entry(), context(db));
    h.decide.mockResolvedValue(IN_LIMIT);

    await expect(tool.handler(entry(), context(db))).resolves.toMatchObject({ deduplicated: true });
  });

  it("429 on the first attempt releases the key: nothing sent, so retry publishes", async () => {
    const { db } = bancoFalso({ sessao: SESSION });
    h.decide.mockResolvedValueOnce(IN_LIMIT);

    const error = await tool.handler(entry(), context(db)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(429);
    expect(h.sendStatusImage).not.toHaveBeenCalled();
    expect(h.registraEnvio).not.toHaveBeenCalled();

    await expect(tool.handler(entry(), context(db))).resolves.toMatchObject({ deduplicated: false });
    expect(h.sendStatusImage).toHaveBeenCalledTimes(1);
  });

  it("Validation rejection does not consume throttling", async () => {
    const { db } = bancoFalso({ sessao: { ...SESSION, status: "SCAN_QR_CODE" } });

    await expect(tool.handler(entry(), context(db))).rejects.toThrow(/canal_desconectado/);

    expect(h.decide).not.toHaveBeenCalled();
    expect(h.registraEnvio).not.toHaveBeenCalled();
  });

  it("Channel rejection does not count a send", async () => {
    h.sendStatusImage.mockRejectedValue(new Error("waha_status_400"));
    const { db } = bancoFalso({ sessao: SESSION });

    await expect(tool.handler(entry(), context(db))).rejects.toThrow(/publicacao_recusada/);

    expect(h.registraEnvio).not.toHaveBeenCalled();
  });

  it("No channel response counts the send because it may have succeeded; retry does not republish", async () => {
    h.sendStatusImage.mockRejectedValue(new Error("waha_timeout: sem resposta em 30000ms"));
    const { db } = bancoFalso({ sessao: SESSION });

    await expect(tool.handler(entry(), context(db))).rejects.toThrow(/publicacao_incerta/);
    await expect(tool.handler(entry(), context(db))).rejects.toThrow(/publicacao_incerta/);

    expect(h.sendStatusImage).toHaveBeenCalledTimes(1);
    expect(h.registraEnvio).toHaveBeenCalledTimes(1);
  });
});

describe("crm_publish_whatsapp_status: optional installation module", () => {
  it("Disabled by default: no enabled module, no tool", () => {
    expect(deModuloDesligado("crm_publish_whatsapp_status", [])).toBe(true);
  });

  it("Enabling the module offers the tool", () => {
    expect(deModuloDesligado("crm_publish_whatsapp_status", ["status_whatsapp"])).toBe(false);
  });
});

describe("crm_publish_whatsapp_status: audit", () => {
  it("Stores mode and count, never phone, caption or image", () => {
    const outside = tool.redigirParaAuditoria!({
      channel_session_id: CHANNEL,
      image_base64: "A".repeat(200),
      contacts: ["5515999990000", "5515988887777"],
      caption: "Promo do João",
    });

    expect(outside).toEqual({
      channel_session_id: CHANNEL,
      audience: "contatos",
      contacts_count: 2,
      caption_present: true,
    });
  });

  it("Publication to everyone is explicitly recorded as a mode", () => {
    expect(tool.redigirParaAuditoria!({ all_contacts: true })).toMatchObject({
      audience: "todos",
      contacts_count: 0,
      caption_present: false,
    });
  });
});
