import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ActionCtx, ActionResultDetail } from "@/lib/automation/types";

const sendMessageHandler = vi.fn();
const spaceSend = vi.fn();
const serviceForAutomation = vi.fn();
const assertCalendarEffectSupabase = vi.fn();
const reportSend = vi.fn();

vi.mock("@/app/api/v1/messages/_handler", () => ({
  sendMessageHandler: (...args: unknown[]) => sendMessageHandler(...args),
}));
vi.mock("@/lib/automation/throttle", () => ({
  spaceOutSend: (...args: unknown[]) => spaceSend(...args),
  checkDailyLimit: vi.fn(async () => ({ allowed: true })),
}));
vi.mock("@/lib/customer-service/origem-automacao", () => ({
  serviceForAutomation: (...args: unknown[]) => serviceForAutomation(...args),
}));
vi.mock("@/lib/calendar/efeito", () => ({
  assertCalendarEffectSupabase: (...args: unknown[]) => assertCalendarEffectSupabase(...args),
}));
vi.mock("@/lib/automation/desfecho-do-envio", () => ({
  reportSend: (...args: unknown[]) => reportSend(...args),
}));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: () => ({}) }));

import { getAction } from "@/lib/automation/actions";
import "@/lib/automation/actions/send-whatsapp";

const ORG = "11111111-1111-4111-8111-111111111111";
const CHANNEL = "22222222-2222-4222-8222-222222222222";
const CONVERSATION = "33333333-3333-4333-8333-333333333333";
const CONTACT = "44444444-4444-4444-8444-444444444444";

const BOUNDARY = {
  organization_id: ORG,
  contact_id: CONTACT,
  conversation_id: CONVERSATION,
  service_revision: 1,
  demanda_id: null,
  demanda_revision: null,
};

function databaseFalse(input: { provider: string | null; ultimoInbound: string | null }) {
  const from = (table: string) => {
    const chainable: Record<string, unknown> = {};
    for (const metodo of ["select", "eq", "is", "in", "order", "limit", "update"]) {
      chainable[metodo] = () => chainable;
    }
    chainable.maybeSingle = async () => {
      if (table === "conversations") {
        return {
          data: { last_inbound_at: input.ultimoInbound, channel_session_id: CHANNEL },
          error: null,
        };
      }
      if (table === "channel_sessions") return { data: { provider: input.provider }, error: null };
      return { data: null, error: null };
    };
    chainable.single = chainable.maybeSingle;
    return chainable;
  };
  return { from } as unknown as ActionCtx["admin"];
}

function run(config: Record<string, unknown>, admin: ActionCtx["admin"]): Promise<ActionResultDetail> {
  const action = getAction("send_whatsapp_message");
  if (!action) throw new Error("send_whatsapp_message não está registrada");
  const ctx: ActionCtx = {
    admin,
    organizationId: ORG,
    ruleId: "regra-1",
    ruleName: "Boas-vindas com catálogo",
    event: { id: "evento-1" } as ActionCtx["event"],
    requestId: "req-1",
    context: { contact: { id: CONTACT, phone_number: "+551****8888" } },
  };
  return action.execute(ctx, config);
}


function send(): Record<string, unknown> {
  const call = sendMessageHandler.mock.calls.at(-1);
  if (!call) throw new Error("o handler de envio não foi chamado");
  return call[2] as Record<string, unknown>;
}

beforeEach(() => {
  vi.clearAllMocks();
  sendMessageHandler.mockResolvedValue({ id: "mensagem-1", status: "sent" });
  spaceSend.mockResolvedValue(undefined);
  serviceForAutomation.mockResolvedValue(BOUNDARY);
  assertCalendarEffectSupabase.mockResolvedValue(undefined);
  reportSend.mockImplementation(async (ctxLocal, type: string) => ({
    type,
    status: "success" as const,
    detail: { message_id: "mensagem-1" },
  }));
});

describe("send_whatsapp_message — NO media (contract from before, intact)", () => {
  it("sends plain text and does not consult the 24-hour window", async () => {
    const r = await run(
      { channel_session_id: CHANNEL, template: "Oi, {{primeiro_nome}}!" },
      databaseFalse({ provider: "meta_cloud", ultimoInbound: null }),
    );

    expect(r.status).toBe("success");
    expect(send()).toMatchObject({ conversation_id: CONVERSATION, type: "text" });
    expect(send().media_url).toBeUndefined();
    expect(send().media_mime).toBeUndefined();
  });
});

describe("send_whatsapp_message — WITH media, the text becomes a CAPTION", () => {
  it("image: `type: image` + `media_url`, and the body is the rendered caption", async () => {
    const r = await run(
      { channel_session_id: CHANNEL, template: "Olha o catálogo, {{primeiro_nome}}.", media_url: "https://cdn.exemplo/oferta.jpg" },
      databaseFalse({ provider: "waha", ultimoInbound: null }),
    );

    expect(r.status).toBe("success");
    expect(sendMessageHandler).toHaveBeenCalledTimes(1);
    expect(send()).toMatchObject({
      conversation_id: CONVERSATION,
      type: "image",
      media_url: "https://cdn.exemplo/oferta.jpg",
      media_mime: "image/jpeg",
    });


    expect(String(send().body)).not.toContain("{{");
    expect(String(send().body).length).toBeGreaterThan(0);
  });

  it("PDF: `type: document` — MIME decides, not the field name", async () => {
    const r = await run(
      { channel_session_id: CHANNEL, template: "Segue a proposta.", media_url: "https://cdn.exemplo/proposta.pdf" },
      databaseFalse({ provider: "waha", ultimoInbound: null }),
    );

    expect(r.status).toBe("success");
    expect(send()).toMatchObject({
      type: "document",
      media_url: "https://cdn.exemplo/proposta.pdf",
      media_mime: "application/pdf",
    });
  });

  it("URL without known extension and without MIME: refuses with reason, without sending anything", async () => {
    const r = await run(
      { channel_session_id: CHANNEL, template: "Segue.", media_url: "https://cdn.exemplo/arquivo-sem-extensao" },
      databaseFalse({ provider: "waha", ultimoInbound: null }),
    );

    expect(r.status).toBe("failed");
    expect(String(r.error)).toMatch(/imagem|PDF/);
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });
});

describe("send_whatsapp_message — audio, video and document (#2972)", () => {
  it("worksheet: comes out as `document` with the caption text, through the same string", async () => {
    const r = await run(
      { channel_session_id: CHANNEL, template: "Segue a planilha.", media_url: "https://cdn.exemplo/custos.xlsx" },
      databaseFalse({ provider: "waha", ultimoInbound: null }),
    );

    expect(r.status).toBe("success");
    expect(send()).toMatchObject({
      type: "document",
      media_url: "https://cdn.exemplo/custos.xlsx",
      media_mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });

    expect(String(send().body).length).toBeGreaterThan(0);
  });

  it("operator audio: comes out as `type: audio` (voice message at the end of the channel)", async () => {
    const r = await run(
      { channel_session_id: CHANNEL, template: "Escuta o recado.", media_url: "https://cdn.exemplo/recado.ogg" },
      databaseFalse({ provider: "waha", ultimoInbound: null }),
    );

    expect(r.status).toBe("success");
    expect(send()).toMatchObject({ type: "audio", media_mime: "audio/ogg" });
  });

  it("short video: comes out as `type: video`", async () => {
    const r = await run(
      { channel_session_id: CHANNEL, template: "Olha o produto.", media_url: "https://cdn.exemplo/produto.mp4" },
      databaseFalse({ provider: "waha", ultimoInbound: null }),
    );

    expect(r.status).toBe("success");
    expect(send()).toMatchObject({ type: "video", media_mime: "video/mp4" });
  });

  it("CONTROL: URL without identifiable type continues to be refused, and nothing comes out", async () => {


    const r = await run(
      { channel_session_id: CHANNEL, template: "Segue.", media_url: "https://cdn.exemplo/relatorio.qzx" },
      databaseFalse({ provider: "waha", ultimoInbound: null }),
    );

    expect(r.status).toBe("failed");
    expect(String(r.error)).toMatch(/image/);
    expect(sendMessageHandler).not.toHaveBeenCalled();
    expect(spaceSend).not.toHaveBeenCalled();
  });
});

describe("send_whatsapp_message — official channel outside the 24 hour window", () => {
  it("media refused for a reason, and the text does NOT come out on its own in its place", async () => {
    const trintaHoursBehind = new Date(Date.now() - 30 * 60 * 60 * 1000).toISOString();
    const r = await run(
      { channel_session_id: CHANNEL, template: "Olha o catálogo.", media_url: "https://cdn.exemplo/oferta.png" },
      databaseFalse({ provider: "meta_cloud", ultimoInbound: trintaHoursBehind }),
    );

    expect(r.status).toBe("failed");
    expect(String(r.error)).toMatch(/Window/i);
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("the SAME channel with the window OPEN sends the media (anti-vacuity)", async () => {
    const oneHourBehind = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const r = await run(
      { channel_session_id: CHANNEL, template: "Olha o catálogo.", media_url: "https://cdn.exemplo/oferta.png" },
      databaseFalse({ provider: "meta_cloud", ultimoInbound: oneHourBehind }),
    );

    expect(r.status).toBe("success");
    expect(send()).toMatchObject({ type: "image", media_url: "https://cdn.exemplo/oferta.png" });
  });

  it("channel without restriction (QR) sends media even if the customer has been silent for days", async () => {


    const oneWeekBehind = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const r = await run(
      { channel_session_id: CHANNEL, template: "Olha a novidade.", media_url: "https://cdn.exemplo/novidade.webp" },
      databaseFalse({ provider: "waha", ultimoInbound: oneWeekBehind }),
    );

    expect(r.status).toBe("success");
    expect(send()).toMatchObject({ type: "image", media_mime: "image/webp" });
  });
});
