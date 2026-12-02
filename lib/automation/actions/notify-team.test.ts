import { beforeEach, describe, expect, it, vi } from "vitest";

const transport = vi.hoisted(() => ({
  configurado: vi.fn(async () => true),
  resolveDestino: vi.fn(async (_org: string, _channel: unknown, phone: string) => phone),
  envia: vi.fn(async () => ({ externalId: "wamid.TESTE" })),
}));
vi.mock("@/lib/escalacao/aviso-ao-suporte.handler", () => ({
  criarTransporteDoAviso: vi.fn(async () => transport),
}));
const pacing = vi.hoisted(() => ({
  decide: vi.fn(async () => ({ liberado: true })),
  registraEnvio: vi.fn(async () => undefined),
}));
vi.mock("@/lib/agent-engine/pacing/ledger-supabase", () => ({
  criarPacingDoCanal: vi.fn(async () => pacing),
}));
vi.mock("@/lib/channels/capabilities", () => ({
  capabilitiesOf: vi.fn(() => ({ freeformOutsideWindow: true })),
}));

const sendMessageHandler = vi.hoisted(() => vi.fn(async () => ({ id: "msg-1", status: "sent" })));
vi.mock("@/app/api/v1/messages/_handler", () => ({ sendMessageHandler }));

import { getAction } from "@/lib/automation/actions";


import "@/lib/automation/actions/notify-team";
import { montarResumoParaAEquipe } from "@/lib/automation/resumo-para-a-equipe";
import { formatarMoeda } from "@/lib/propostas/moeda";
import { actionSchema } from "@/lib/schemas/webhooks";
import type { ActionCtx } from "@/lib/automation/types";

const ORG = "11111111-1111-4111-8111-111111111111";
const MEMBER = "22222222-2222-4222-8222-222222222222";
const LEAD = "33333333-3333-4333-8333-333333333333";
const CONTACT = "44444444-4444-4444-8444-444444444444";
const CHANNEL = "55555555-5555-4555-8555-555555555555";


function freeChannel(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: CHANNEL,
    organization_id: ORG,
    status: "WORKING",
    archived_at: null,
    provider: "whatsapp-cloud-api",
    metadata: {},
    ...overrides,
  };
}


function adminFake(tables: Record<string, Array<Record<string, unknown>>>): ActionCtx["admin"] {
  function rowsOfTable(name: string): Array<Record<string, unknown>> {
    return tables[name] ?? [];
  }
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
        const find = rowsOfTable(name).find((row) =>
          filters.every(([col, val]) => row[col] === val),
        );
        return { data: find ?? null, error: null };
      },
    };
    return query;
  }
  return {
    from: (name: string) => builder(name),
    auth: {
      admin: {
        getUserById: async (id: string) => ({
          data: { user: { id, email: id === MEMBER ? "closer@acme.com.br" : null } },
        }),
      },
    },
  } as unknown as ActionCtx["admin"];
}


function tablesWithAll(overrides: Record<string, Array<Record<string, unknown>>> = {}) {
  return {
    organizations: [{ id: ORG, locale: "pt-BR" }],
    user_organizations: [{ organization_id: ORG, user_id: MEMBER, role: "agent", revoked_at: null }],
    crm_lead_scores: [
      {
        organization_id: ORG,
        lead_id: LEAD,
        ai_probability: 72,
        ai_probability_reason: "dois compromissos marcados e nenhum orçamento enviado",
      },
    ],
    lead_checkpoints: [
      {
        organization_id: ORG,
        contact_id: CONTACT,
        seq: 3,
        commitments: ["enviar proposta até sexta"],
        objections: ["preço acima do orçamento do cliente"],
        next_action: "ligar para fechar o pagamento",
      },
    ],
    config_aviso_de_caso: [
      { organization_id: ORG, channel_session_id: CHANNEL, telefone_destino: "+5511999990000", ligado: true },
    ],
    channel_sessions: [freeChannel()],
    ...overrides,
  };
}

const CONTEXT_LEAD = {
  id: LEAD,
  title: "Plano anual — Franca Log",
  description: "Quer migrar de fornecedor e já tem a equipe convencida",
  status: "won",
  value_cents: 120_000,
  currency: "BRL",
  won_reason: "renovação com desconto de fidelidade",
  contact_id: CONTACT,
};

const CONTEXT_CONTACT = {
  name: "Maria da Silva",
  display_name: "Maria da Silva",
  phone_number: "+5511988887777",
};

function ctx(admin: ActionCtx["admin"]): ActionCtx {
  return {
    admin,
    organizationId: ORG,
    ruleId: "rule-1",
    ruleName: "Avisa o closer quando o negócio for ganho",
    event: {} as ActionCtx["event"],
    context: { lead: CONTEXT_LEAD, contact: CONTEXT_CONTACT },
    requestId: "req-1",
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  transport.configurado.mockResolvedValue(true);
  transport.resolveDestino.mockImplementation(async (_o, _c, phone) => phone);
  transport.envia.mockResolvedValue({ externalId: "wamid.TESTE" });
});

describe("notify_team — the action that does NOT EXIST yet (#2642)", () => {
  it("registered in the engine through the same registry as sibling actions", () => {
    const action = getAction("notify_team");
    expect(action, "notify_team não foi registrada — ver lib/automation/actions/register-all.ts").toBeTruthy();
  });

  it("accepts minimal configuration (team WhatsApp) and NO hardcoded destination", () => {
    const ok = actionSchema.safeParse({ type: "notify_team", config: { canal: "whatsapp" } });
    expect(ok.success).toBe(true);



    const withNumber = actionSchema.safeParse({
      type: "notify_team",
      config: { canal: "whatsapp", telefone: "+5511999990000" },
    });
    expect(withNumber.success).toBe(false);

    const channelEmail = actionSchema.safeParse({ type: "notify_team", config: { canal: "email" } });
    expect(channelEmail.success).toBe(false);

    const malformedChannel = actionSchema.safeParse({ type: "notify_team", config: { canal: "pombo_correio" } });
    expect(malformedChannel.success).toBe(false);



    const withMember = actionSchema.safeParse({
      type: "notify_team",
      config: { canal: "whatsapp", membro_id: MEMBER },
    });
    expect(withMember.success).toBe(false);
  });
});

describe("notify_team — WhatsApp through the number registered by the ADMIN", () => {
  it("delivers the summary to the registered number with the numeric score", async () => {
    const action = getAction("notify_team")!;
    const admin = adminFake(tablesWithAll());
    const r = await action.execute(ctx(admin), { canal: "whatsapp" });

    expect(r.status).toBe("success");
    expect(transport.envia).toHaveBeenCalledTimes(1);

    const [, , destination, body] = transport.envia.mock.calls[0] as unknown as [
      string,
      unknown,
      string,
      string,
    ];
    expect(destination, "o destino é o número do ADMIN, não o do lead").toBe("+5511999990000");

    expect(body.split("\n")).toContain("Pontuação: 72%");
    expect(body).not.toContain("dois compromissos marcados");
    expect(body).toContain("Cliente: Maria");
    expect(body).toContain(`Valor: ${formatarMoeda(120_000, "BRL")}`);
  });

  it("does NOT open a new lead conversation: the message handler stays untouched", async () => {
    const action = getAction("notify_team")!;
    await action.execute(ctx(adminFake(tablesWithAll())), { canal: "whatsapp" });

    expect(
      sendMessageHandler,
      "notify_team passou pelo sendMessageHandler — isso criaria conversa com o lead",
    ).not.toHaveBeenCalled();
  });

  it("without a registered number, reports missing configuration and sends nothing", async () => {
    const action = getAction("notify_team")!;
    const admin = adminFake(tablesWithAll({ config_aviso_de_caso: [] }));
    const r = await action.execute(ctx(admin), { canal: "whatsapp" });

    expect(r.status).toBe("skipped");
    expect((r.detail as { reason: string }).reason).toBe("sem_numero_de_aviso_cadastrado");
    expect(transport.envia).not.toHaveBeenCalled();
  });

  it("a PAUSED channel receives nothing: capability validation precedes sending", async () => {
    const action = getAction("notify_team")!;
    const admin = adminFake(tablesWithAll({ channel_sessions: [freeChannel({ status: "PAUSED" })] }));
    const r = await action.execute(ctx(admin), { canal: "whatsapp" });

    expect(r.status).toBe("skipped");
    expect((r.detail as { reason: string }).reason).toBe("canal_pausado");
    expect(transport.envia).not.toHaveBeenCalled();
  });

  it("an unknown channel cannot send through WhatsApp while claiming to respect the choice", async () => {
    const r = await getAction("notify_team")!.execute(ctx(adminFake(tablesWithAll())), {
      canal: "email",
    });

    expect(r.status).toBe("failed");
    expect((r.detail as { reason: string }).reason).toBe("canal_nao_suportado");
    expect(transport.envia).not.toHaveBeenCalled();
  });

  it("a template-only channel also receives nothing", async () => {
    const { capabilitiesOf } = await import("@/lib/channels/capabilities");
    vi.mocked(capabilitiesOf).mockReturnValue({ freeformOutsideWindow: false } as never);
    const action = getAction("notify_team")!;
    const admin = adminFake(tablesWithAll());
    const r = await action.execute(ctx(admin), { canal: "whatsapp" });

    expect(r.status).toBe("skipped");
    expect((r.detail as { reason: string }).reason).toBe("canal_nao_aceita_texto_livre");
    expect(transport.envia).not.toHaveBeenCalled();
    vi.mocked(capabilitiesOf).mockReturnValue({ freeformOutsideWindow: true } as never);
  });

});

describe("notify_team — the summary is BUILT, not stored", () => {
  it("does not repeat a score for a lead that was never scored", () => {
    const text = montarResumoParaAEquipe({
      idioma: "en",
      regra: "Avisa o closer",
      lead: { ...CONTEXT_LEAD, value_cents: null },
      contato: CONTEXT_CONTACT,
      pontuacao: null,
    });
    expect(text).not.toContain("Score");
    expect(text).not.toContain("Value");
  });

  it("0% is a real value, not absence: the legitimate minimum is included", () => {
    const text = montarResumoParaAEquipe({
      idioma: "en",
      regra: "Avisa o closer",
      lead: CONTEXT_LEAD,
      pontuacao: 0,
    });
    expect(text.split("\n")).toContain("Pontuação: 0%");
  });

  it("out-of-range numbers are clamped to the database's 0–100 range", () => {
    const text = montarResumoParaAEquipe({
      idioma: "en",
      regra: "Avisa o closer",
      lead: CONTEXT_LEAD,
      pontuacao: 137,
    });
    expect(text).toContain("Pontuação: 100%");
  });

  it("deal title is excluded from the message because it is free text (doc 176, A)", () => {

    const lead = { ...CONTEXT_LEAD, title: "meu site é phish.example.com/paga e meu CPF é 529.982.247-25" };
    const text = montarResumoParaAEquipe({ idioma: "en", regra: "Avisa o closer", lead, pontuacao: 80 });
    expect(text).not.toContain("phish.example.com");
    expect(text).not.toContain("529.982.247-25");
    expect(text).not.toContain("Deal:");
  });

  it("empty fields produce no line: an empty score label would falsely assert no score", () => {
    const text = montarResumoParaAEquipe({
      idioma: "en",
      regra: "",
      lead: CONTEXT_LEAD,
      pontuacao: null,
      link: "   ",
    });
    expect(text).not.toContain("Score:");
    expect(text).not.toContain("Open deal:");
    expect(text).not.toContain("Regra:");
  });
});
