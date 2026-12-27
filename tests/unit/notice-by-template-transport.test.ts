import { beforeEach, describe, expect, it, vi } from "vitest";

const adapter = vi.hoisted(() => ({
  send: vi.fn(async () => ({ externalId: "texto-1" })),
  isConfigured: vi.fn(() => true),
  resolveRecipient: vi.fn(() => "5531900000000"),
}));
vi.mock("@/lib/channels", () => ({
  getAdapter: vi.fn(() => adapter),
  resolveSessionRef: vi.fn(() => "conta-1"),
  CHANNEL_SESSION_REF_COLUMNS: "provider",
}));
const sendTemplateDirect = vi.hoisted(() => vi.fn(async () => ({ externalId: "modelo-1" })));
vi.mock("@/lib/channels/direct-template", () => ({ sendTemplateDirectly: sendTemplateDirect }));

import { createNoticeTransport } from "@/lib/escalation/notice-on-support.handler";
import type { NoticeChannel } from "@/lib/escalation/notice-on-support";
import type { NoticeTemplate } from "@/lib/escalation/notice-template";

const ORG = "11111111-1111-4111-8111-111111111111";
const CHANNEL: NoticeChannel = {
  id: "22222222-2222-4222-8222-222222222222",
  status: "WORKING",
  archived_at: null,
  aceitaMensagemLivre: false,
};
const TEMPLATE: NoticeTemplate = {
  id: "33333333-3333-4333-8333-333333333333",
  name: "aviso_da_equipe",
  language: "pt_BR",
  chave: "1",
  corpo: "🔔 Aviso\n\n{{1}}\n\nAbra o CRM.",
};
const NOTICE = "Resumo do lead para a equipe\n\nCliente: Maria\nAbrir negócio: https://crm.exemplo.com.br/app/leads/1";

function admin() {
  const q = {
    select: () => q,
    eq: () => q,
    maybeSingle: async () => ({ data: { provider: "provedor-do-teste" }, error: null }),
  };
  return { from: () => q } as never;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("createTransporteDoAviso — free text or template", () => {
  it("without a model, the warning comes out as TEXT via the adapter — the usual path", async () => {
    const t = await createNoticeTransport(admin());
    const r = await t.envia(ORG, CHANNEL, "5531900000000", NOTICE);
    expect(r.externalId).toBe("texto-1");
    expect(adapter.send).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: ORG, sessionRef: "conta-1", kind: "text", body: NOTICE }),
    );
    expect(sendTemplateDirect).not.toHaveBeenCalled();
  });

  it("with a model, the SAME text goes in the model variable, on a single line", async () => {
    const t = await createNoticeTransport(admin());
    const r = await t.envia(ORG, CHANNEL, "5531900000000", NOTICE, { modelo: TEMPLATE });
    expect(r.externalId).toBe("modelo-1");
    expect(adapter.send).not.toHaveBeenCalled();
    expect(sendTemplateDirect).toHaveBeenCalledTimes(1);
    const [, send] = sendTemplateDirect.mock.calls[0]! as unknown as [unknown, Record<string, unknown>];
    expect(send).toMatchObject({
      organizationId: ORG,
      channelSessionId: CHANNEL.id,
      provider: "provedor-do-teste",
      sessionRef: "conta-1",
      to: "5531900000000",
      name: "aviso_da_equipe",
      language: "pt_BR",
      values: {
        "1": "Resumo do lead para a equipe · Cliente: Maria · Abrir negócio: https://crm.exemplo.com.br/app/leads/1",
      },
    });
    expect(String((send.values as Record<string, string>)["1"])).not.toMatch(/\n/);
  });

  it("the key of the value is that of the model — in named format, the name of the variable", async () => {
    const t = await createNoticeTransport(admin());
    await t.envia(ORG, CHANNEL, "5531900000000", "Lead novo", { modelo: { ...TEMPLATE, chave: "texto" } });
    const [, send] = sendTemplateDirect.mock.calls[0]! as unknown as [unknown, Record<string, unknown>];
    expect(send.values).toEqual({ texto: "Lead novo" });
  });

  it("`modelo: null` is the same as having no model", async () => {
    const t = await createNoticeTransport(admin());
    await t.envia(ORG, CHANNEL, "5531900000000", NOTICE, { modelo: null });
    expect(adapter.send).toHaveBeenCalledTimes(1);
    expect(sendTemplateDirect).not.toHaveBeenCalled();
  });
});
