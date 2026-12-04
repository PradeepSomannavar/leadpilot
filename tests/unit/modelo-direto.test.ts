import { beforeEach, describe, expect, it, vi } from "vitest";

const checkDefinition = vi.hoisted(() => vi.fn(async () => ({ name: "aviso", slots: [] })));
vi.mock("@/lib/channels/conferir-definicao", () => ({ verifyDefinition: checkDefinition }));
const getAdapter = vi.hoisted(() => vi.fn());
vi.mock("@/lib/channels/index", () => ({ getAdapter }));
const sendTemplateForSession = vi.hoisted(() => vi.fn(async () => "direto-1"));
vi.mock("@/lib/channels/meta/send-template-for-session", () => ({ sendTemplateForSession }));

import { sendTemplateDirectly } from "@/lib/channels/modelo-direto";

const SEND = {
  organizationId: "11111111-1111-4111-8111-111111111111",
  channelSessionId: "22222222-2222-4222-8222-222222222222",
  provider: "provedor-do-teste",
  sessionRef: "conta-1",
  to: "5531900000000",
  name: "aviso_da_equipe",
  language: "pt_BR",
  values: { "1": "Lead novo · Cliente: Maria" },
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("enviarModeloDireto", () => {
  it("check the definition of THIS connection before sending anything", async () => {
    getAdapter.mockReturnValue({ sendTemplate: vi.fn(async () => ({ externalId: "x" })) });
    await sendTemplateDirectly({} as never, SEND);
    expect(checkDefinition).toHaveBeenCalledWith(expect.anything(), {
      organizationId: SEND.organizationId,
      channelSessionId: SEND.channelSessionId,
      name: SEND.name,
      language: SEND.language,
      values: SEND.values,
    });
  });

  it("the adapter that speaks model receives the contract conferred", async () => {
    const sendTemplate = vi.fn(async () => ({ externalId: "parceiro-1" }));
    getAdapter.mockReturnValue({ sendTemplate });
    const r = await sendTemplateDirectly({} as never, SEND);
    expect(r).toEqual({ externalId: "parceiro-1" });
    expect(sendTemplate).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: SEND.organizationId,
        sessionRef: "conta-1",
        to: "5531900000000",
        name: "aviso_da_equipe",
        values: SEND.values,
        contrato: { name: "aviso", slots: [] },
      }),
    );
    expect(sendTemplateForSession).not.toHaveBeenCalled();
  });

  it("without `sendTemplate` on the adapter, send the official number directly", async () => {
    getAdapter.mockReturnValue({});
    const r = await sendTemplateDirectly({} as never, SEND);
    expect(r).toEqual({ externalId: "direto-1" });
    expect(sendTemplateForSession).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ channelSessionId: SEND.channelSessionId, sessionRef: "conta-1", to: SEND.to }),
    );
  });

  it("the pre-flight that launches prevents sending — the crooked definition does not come out", async () => {
    checkDefinition.mockRejectedValueOnce(new Error("template_obsoleto"));
    const sendTemplate = vi.fn();
    getAdapter.mockReturnValue({ sendTemplate });
    await expect(sendTemplateDirectly({} as never, SEND)).rejects.toThrow("template_obsoleto");
    expect(sendTemplate).not.toHaveBeenCalled();
  });
});
