import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ActionCtx, ActionResultDetail } from "@/lib/automation/types";
import { classificarMidiaComLegenda } from "@/lib/messaging/media/midia-com-legenda";
import { wahaSendPlanFor } from "@/lib/waha/media-send";

const sendMessageHandler = vi.fn();
const spaceSend = vi.fn();
const serviceForAutomation = vi.fn();
const assertCalendarEffectSupabase = vi.fn();
const reportSend = vi.fn();

vi.mock("@/app/api/v1/messages/_handler", () => ({
  sendMessageHandler: (...args: unknown[]) => sendMessageHandler(...args),
}));
vi.mock("@/lib/automation/throttle", () => ({
  espacarEnvio: (...args: unknown[]) => spaceSend(...args),
  checkDailyLimit: vi.fn(async () => ({ allowed: true })),
}));
vi.mock("@/lib/atendimento/origem-automacao", () => ({
  serviceForAutomation: (...args: unknown[]) => serviceForAutomation(...args),
}));
vi.mock("@/lib/agenda/efeito", () => ({
  assertAgendaEffectSupabase: (...args: unknown[]) => assertCalendarEffectSupabase(...args),
}));
vi.mock("@/lib/automation/desfecho-do-envio", () => ({
  reportarEnvio: (...args: unknown[]) => reportSend(...args),
}));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: () => ({}) }));

import { getAction } from "@/lib/automation/actions";
import "@/lib/automation/actions/send-whatsapp";

const ORG = "11111111-1111-4111-8111-111111111111";
const CHANNEL = "22222222-2222-4222-8222-222222222222";
const CONVERSATION = "33333333-3333-4333-8333-333333333333";
const CONTACT = "44444444-4444-4444-8444-444444444444";
const HOUR = 3_600_000;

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
        return { data: { last_inbound_at: input.ultimoInbound, channel_session_id: CHANNEL }, error: null };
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
    ruleName: "Boas-vindas em áudio",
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

describe("classifyMediaWithCaption — the new types (#2972)", () => {
  it("audio: classified as `audio`, with the MIME that the ruler derived", () => {
    for (const [url, mime] of [
      ["https://cdn.exemplo/recado.ogg", "audio/ogg"],
      ["https://cdn.exemplo/recado.opus", "audio/ogg"],
      ["https://cdn.exemplo/recado.mp3", "audio/mpeg"],
      ["https://cdn.exemplo/recado.m4a", "audio/mp4"],
    ] as const) {
      expect(classificarMidiaComLegenda(url), url).toEqual({ ok: true, type: "audio", mime });
    }
  });

  it("video: rated `video`", () => {
    for (const [url, mime] of [
      ["https://cdn.exemplo/produto.mp4", "video/mp4"],
      ["https://cdn.exemplo/produto.3gp", "video/3gpp"],
      ["https://cdn.exemplo/produto.mov", "video/quicktime"],
    ] as const) {
      expect(classificarMidiaComLegenda(url), url).toEqual({ ok: true, type: "video", mime });
    }
  });

  it("any document: spreadsheet, docx, pptx, zip and csv come out as `document`", () => {
    for (const url of [
      "https://cdn.exemplo/custos.xlsx",
      "https://cdn.exemplo/contrato.docx",
      "https://cdn.exemplo/catalogo.pptx",
      "https://cdn.exemplo/pacote.zip",
      "https://cdn.exemplo/dados.csv",
    ]) {
      expect(classificarMidiaComLegenda(url), url).toMatchObject({ ok: true, type: "document" });
    }
  });

  it("the declared MIME continues to beat the extension in new types", () => {


    expect(classificarMidiaComLegenda("https://cdn.exemplo/x.ogg", "video/mp4")).toEqual({
      ok: true,
      type: "video",
      mime: "video/mp4",
    });
  });

  it("CONTROL: image and PDF remain identical to what #2856 published", () => {
    expect(classificarMidiaComLegenda("https://cdn.exemplo/a.png")).toEqual({
      ok: true,
      type: "image",
      mime: "image/png",
    });
    expect(classificarMidiaComLegenda("https://cdn.exemplo/contrato.pdf")).toEqual({
      ok: true,
      type: "document",
      mime: "application/pdf",
    });
  });

  it("CONTROL: what is not an identifiable file remains REFUSED", () => {
    for (const url of [
      "https://cdn.exemplo/arquivo-sem-extensao",
      "https://cdn.exemplo/relatorio.qzx",
      "nao-e-url",
      "https://cdn.exemplo/",


      "https://cdn.exemplo/gravacao.webm",
    ]) {
      const r = classificarMidiaComLegenda(url);
      expect(r.ok, url).toBe(false);
      if (!r.ok) expect(r.motivo).toMatch(/image/);
    }
  });
});

describe("wahaSendPlanFor — the endpoint each type uses", () => {
  it("audio comes out through `sendVoice` with `convert: true` (voice message, not file)", () => {
    expect(
      wahaSendPlanFor("audio", { url: "https://cdn.exemplo/recado.ogg", mime: "audio/ogg" }),
    ).toEqual({
      endpoint: "sendVoice",
      payload: { file: { url: "https://cdn.exemplo/recado.ogg", mimetype: "audio/ogg" }, convert: true },
    });
  });

  it("video comes out through `sendVideo`, with the subtitle text when there is", () => {
    expect(
      wahaSendPlanFor("video", { url: "https://cdn.exemplo/produto.mp4", mime: "video/mp4", caption: "Olha o produto." }),
    ).toMatchObject({
      endpoint: "sendVideo",
      payload: { convert: true, caption: "Olha o produto." },
    });
  });

  it("document comes out through `sendFile`, with the caption text when there is", () => {
    expect(
      wahaSendPlanFor("document", { url: "https://cdn.exemplo/custos.xlsx", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", caption: "Segue a planilha." }),
    ).toMatchObject({
      endpoint: "sendFile",
      payload: { caption: "Segue a planilha." },
    });
  });

  it("audio does NOT have subtitles: on WhatsApp the voice note does not have `caption`", () => {


    const plan = wahaSendPlanFor("audio", {
      url: "https://cdn.exemplo/recado.ogg",
      mime: "audio/ogg",
      caption: "Escuta o recado.",
    });
    expect(plan.payload).not.toHaveProperty("caption");
  });
});

describe("send_whatsapp_message — new types go out through the SAME chain as #2856", () => {
  it("operator audio: arrives at the handler as `audio`, with URL, MIME and subtitle text", async () => {
    const r = await run(
      { channel_session_id: CHANNEL, template: "Escuta o recado, {{primeiro_nome}}.", media_url: "https://cdn.exemplo/recado.ogg" },
      databaseFalse({ provider: "waha", ultimoInbound: null }),
    );

    expect(r.status).toBe("success");
    expect(sendMessageHandler).toHaveBeenCalledTimes(1);
    expect(send()).toMatchObject({
      conversation_id: CONVERSATION,
      type: "audio",
      media_url: "https://cdn.exemplo/recado.ogg",
      media_mime: "audio/ogg",
    });

    expect(String(send().body)).not.toContain("{{");
    expect(String(send().body).length).toBeGreaterThan(0);
  });

  it("short video: arrives at the handler as `video`", async () => {
    const r = await run(
      { channel_session_id: CHANNEL, template: "Olha o produto.", media_url: "https://cdn.exemplo/produto.mp4" },
      databaseFalse({ provider: "waha", ultimoInbound: null }),
    );

    expect(r.status).toBe("success");
    expect(send()).toMatchObject({ type: "video", media_url: "https://cdn.exemplo/produto.mp4", media_mime: "video/mp4" });
  });

  it("generic document: arrives at the handler as `document`", async () => {
    const r = await run(
      { channel_session_id: CHANNEL, template: "Segue a planilha.", media_url: "https://cdn.exemplo/custos.xlsx" },
      databaseFalse({ provider: "waha", ultimoInbound: null }),
    );

    expect(r.status).toBe("success");
    expect(send()).toMatchObject({ type: "document", media_url: "https://cdn.exemplo/custos.xlsx" });
  });

  it("CONTROL: the official channel with the window CLOSED refuses new types — and the text does not come out on its own", async () => {
    const trintaHoursBehind = new Date(Date.now() - 30 * HOUR).toISOString();
    for (const average_url of [
      "https://cdn.exemplo/recado.ogg",
      "https://cdn.exemplo/produto.mp4",
      "https://cdn.exemplo/custos.xlsx",
    ]) {
      vi.clearAllMocks();
      const r = await run(
        { channel_session_id: CHANNEL, template: "Olha isso.", media_url: average_url },
        databaseFalse({ provider: "meta_cloud", ultimoInbound: trintaHoursBehind }),
      );

      expect(r.status, average_url).toBe("failed");
      expect(String(r.error), average_url).toMatch(/24-hour window is closed/i);
      expect(sendMessageHandler, average_url).not.toHaveBeenCalled();
      expect(spaceSend, average_url).not.toHaveBeenCalled();
    }
  });

  it("CONTROL: image and PDF continue to appear the same, with the caption", async () => {
    const image = await run(
      { channel_session_id: CHANNEL, template: "Olha o catálogo.", media_url: "https://cdn.exemplo/oferta.png" },
      databaseFalse({ provider: "waha", ultimoInbound: null }),
    );
    expect(image.status).toBe("success");
    expect(send()).toMatchObject({ type: "image", media_mime: "image/png" });
    expect(String(send().body).length).toBeGreaterThan(0);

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

    const pdf = await run(
      { channel_session_id: CHANNEL, template: "Segue a proposta.", media_url: "https://cdn.exemplo/proposta.pdf" },
      databaseFalse({ provider: "waha", ultimoInbound: null }),
    );
    expect(pdf.status).toBe("success");
    expect(send()).toMatchObject({ type: "document", media_mime: "application/pdf" });
  });
});
