import { beforeEach, describe, expect, it, vi } from "vitest";

const transport = vi.hoisted(() => ({
  configurado: vi.fn(async () => true),
  resolveDestino: vi.fn(async (org: string, channel: unknown, phone: string) => phone),
  envia: vi.fn(async () => ({ externalId: "modelo.TESTE" })),
}));
vi.mock("@/lib/escalation/notice-on-support.handler", () => ({
  createNoticeTransport: vi.fn(async () => transport),
}));
const pacing = vi.hoisted(() => ({
  decide: vi.fn(async () => ({ liberado: true })),
  registraEnvio: vi.fn(async () => undefined),
}));
vi.mock("@/lib/agent-engine/pacing/ledger-supabase", () => ({
  createChannelPacing: vi.fn(async () => pacing),
}));

vi.mock("@/lib/channels/capabilities", () => ({
  capabilitiesOf: vi.fn(() => ({ freeformOutsideWindow: false })),
}));
const loadTemplateOfNotice = vi.hoisted(() => vi.fn());
vi.mock("@/lib/escalation/notice-template", () => ({ loadNoticeTemplate: loadTemplateOfNotice }));

import { getAction } from "@/lib/automation/actions";
import "@/lib/automation/actions/notify-team";
import type { ActionCtx } from "@/lib/automation/types";
import type { NoticeTemplate } from "@/lib/escalation/notice-template";

const ORG = "11111111-1111-4111-8111-111111111111";
const LEAD = "33333333-3333-4333-8333-333333333333";
const CONTACT = "44444444-4444-4444-8444-444444444444";
const CHANNEL = "55555555-5555-4555-8555-555555555555";
const TEMPLATE_ID = "66666666-6666-4666-8666-666666666666";
const DESTINATION = "+5531900000001";

const TEMPLATE: NoticeTemplate = {
  id: TEMPLATE_ID,
  name: "aviso_da_equipe",
  language: "pt_BR",
  chave: "1",
  corpo: "🔔 Aviso\n\n{{1}}\n\nAbra o CRM.",
};

function adminFake(tables: Record<string, Array<Record<string, unknown>>>): ActionCtx["admin"] {
  function builder(name: string) {
    const filters: Array<[string, unknown]> = [];
    const query = {
      select: () => query,
      eq: (col: string, val: unknown) => {
        filters.push([col, val]);
        return query;
      },
      is: (col: string, val: unknown) => {
        filters.push([col, val]);
        return query;
      },
      order: () => query,
      limit: () => query,
      maybeSingle: async () => {
        const thinks = (tables[name] ?? []).find((row) => filters.every(([c, v]) => row[c] === v));
        return { data: thinks ?? null, error: null };
      },
    };
    return query;
  }
  return { from: (name: string) => builder(name) } as unknown as ActionCtx["admin"];
}

function tables(config: Record<string, unknown>) {
  return {
    organizations: [{ id: ORG, locale: "pt-BR" }],
    config_aviso_de_caso: [
      { organization_id: ORG, channel_session_id: CHANNEL, telefone_destino: DESTINATION, ligado: true, ...config },
    ],
    channel_sessions: [
      { id: CHANNEL, organization_id: ORG, status: "WORKING", archived_at: null, provider: "oficial-do-teste", metadata: {} },
    ],
  };
}

function ctx(admin: ActionCtx["admin"]): ActionCtx {
  return {
    admin,
    organizationId: ORG,
    ruleId: "rule-1",
    ruleName: "Formulário: aviso à equipe",
    event: {} as ActionCtx["event"],
    context: {
      lead: { id: LEAD, title: "Test", status: "open", contact_id: CONTACT },
      contact: { name: "Ana Teste", display_name: "Ana Teste", phone_number: "+5531900000002" },
    },
    requestId: "req-1",
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  transport.configurado.mockResolvedValue(true);
  transport.envia.mockResolvedValue({ externalId: "modelo.TESTE" });
});

describe("notify_team — official number", () => {
  it("without a chosen model, jump with the SAME reason as before, without touching the net", async () => {
    const r = await getAction("notify_team")!.execute(ctx(adminFake(tables({ modelo_id: null }))), {
      canal: "whatsapp",
    });
    expect(r).toMatchObject({ status: "skipped", detail: { reason: "canal_nao_aceita_texto_livre" } });
    expect(loadTemplateOfNotice).not.toHaveBeenCalled();
    expect(transport.envia).not.toHaveBeenCalled();
  });

  it("with the approved model chosen in Notices, the summary appears INSIDE the model", async () => {
    loadTemplateOfNotice.mockResolvedValue({ ok: true, modelo: TEMPLATE });
    const r = await getAction("notify_team")!.execute(ctx(adminFake(tables({ modelo_id: TEMPLATE_ID }))), {
      canal: "whatsapp",
    });
    expect(r).toMatchObject({
      status: "success",
      detail: { reason: "whatsapp_enviado", canal: "whatsapp", modelo: "aviso_da_equipe" },
    });

    expect(loadTemplateOfNotice).toHaveBeenCalledWith(expect.anything(), {
      organizationId: ORG,
      channelSessionId: CHANNEL,
      modeloId: TEMPLATE_ID,
    });
    expect(transport.envia).toHaveBeenCalledTimes(1);
    const [, , destination, body, options] = transport.envia.mock.calls[0] as unknown as [
      string,
      unknown,
      string,
      string,
      { modelo: NoticeTemplate },
    ];
    expect(destination).toBe(DESTINATION);
    expect(body).toContain("Ana");
    expect(options).toEqual({ modelo: TEMPLATE });

    expect(pacing.registraEnvio).toHaveBeenCalledTimes(1);
  });

  it("the model that no longer serves jumps again — checked in the shot", async () => {
    loadTemplateOfNotice.mockResolvedValue({ ok: false, motivo: "nao_aprovado" });
    const r = await getAction("notify_team")!.execute(ctx(adminFake(tables({ modelo_id: TEMPLATE_ID }))), {
      canal: "whatsapp",
    });
    expect(r).toMatchObject({ status: "skipped", detail: { reason: "canal_nao_aceita_texto_livre" } });
    expect(transport.envia).not.toHaveBeenCalled();
  });
});
