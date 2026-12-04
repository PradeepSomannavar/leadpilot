import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/agent-engine/agent/decisao-de-acao", () => ({ decideAction: vi.fn() }));

import { getAction, registerAction } from "@/lib/automation/actions";
import type { ActionCtx } from "@/lib/automation/types";
import { decideAction } from "@/lib/agent-engine/agent/decisao-de-acao";

import "@/lib/automation/actions/ai-decide";

import { lerMapaDeMotivos } from "./helpers/motivos-de-parada";

const decide = vi.mocked(decideAction);

const ORG = "11111111-1111-4111-8111-111111111111";
const RULE = "22222222-2222-4222-8222-222222222222";
const REASON = "ai_decide_desligado_na_empresa";
const REASON_ILEGIVEL = "ai_decide_interruptor_ilegivel";

const CONFIG = {
  custo_de_token: true,
  instrucao: "Se demonstrou interesse em parcelamento, marque como quente.",
  opcoes: [
    {
      id: "quente",
      rotulo: "Marcar como quente",
      acao: { type: "add_tag", config: { tags: ["quente"] } },
    },
    {
      id: "retorno",
      rotulo: "Criar tarefa de retorno",
      acao: { type: "add_tag", config: { tags: ["retorno"] } },
    },
  ],
};

function adminWithSettings(settings: unknown): ActionCtx["admin"] {
  return {
    from(table: string) {
      const b: Record<string, unknown> = {};
      b.select = () => b;
      b.eq = () => b;
      b.maybeSingle = async () =>
        table === "organizations"
          ? { data: settings === undefined ? null : { settings }, error: null }
          : { data: null, error: null };
      return b;
    },
  } as unknown as ActionCtx["admin"];
}

function ctx(admin: ActionCtx["admin"]): ActionCtx {
  return {
    admin,
    organizationId: ORG,
    ruleId: RULE,
    ruleName: "Regra de teste",
    requestId: "evt-1",
    event: {
      id: "evt-1",
      organization_id: ORG,
      event_type: "message.received",
      entity_kind: "crm_lead",
      entity_id: "33333333-3333-4333-8333-333333333333",
      payload: {},
      metadata: {},
      consumed_by: [],
      attempts: 0,
    },
    context: {},
  } as ActionCtx;
}

const executor = () => getAction("ai_decide")!;


const SETTINGS_DISABLED = { automacoes: { ai_decide: false } };

beforeEach(() => {
  decide.mockReset();

  decide.mockResolvedValue({ ok: false, motivo: "resposta_vazia" });
});

describe("company switch OFF: model is not queried", () => {
  it("does not call the model once and run records the reason for the brake", async () => {
    const result = await executor().execute(
      ctx(adminWithSettings(SETTINGS_DISABLED)),
      structuredClone(CONFIG),
    );

    expect(
      decide,
      "o modelo foi consultado com o interruptor da empresa desligado",
    ).not.toHaveBeenCalled();
    expect(result).toEqual({
      type: "ai_decide",
      status: "skipped",
      detail: { reason: REASON },
    });
  });

});

describe("company switch ON (positive control)", () => {
  it("calls the model — without this case, the top red would prove nothing", async () => {
    const result = await executor().execute(
      ctx(adminWithSettings({ automacoes: { ai_decide: true } })),
      structuredClone(CONFIG),
    );

    expect(decide, "com o interruptor ligado o modelo tem de ser consultado").toHaveBeenCalledTimes(1);


    expect(result.status).toBe("failed");
    expect(result.detail).toEqual({ reason: "resposta_vazia" });
  });

  it("without the key recorded, the default is ON — rule from #2228 continues to decide", async () => {
    await executor().execute(ctx(adminWithSettings({})), structuredClone(CONFIG));

    expect(decide, "settings sem a chave tem de manter o padrão ligado").toHaveBeenCalledTimes(1);
  });
});


const adminWithError = {
  from() {
    const b: Record<string, unknown> = {};
    b.select = () => b;
    b.eq = () => b;
    b.maybeSingle = async () => ({ data: null, error: { message: "rede" } });
    return b;
  },
} as unknown as ActionCtx["admin"];


const adminThatLanca = {} as ActionCtx["admin"];

describe("company switch UNLEGIBLE: when in doubt about acting, do not act", () => {
  it.each([
    ["erro devolvido pela leitura", adminWithError],
    ["exceção na leitura", adminThatLanca],
  ])("%s: does not consult the model and records its own reason", async (caseValue, admin) => {
    const result = await executor().execute(ctx(admin), structuredClone(CONFIG));

    expect(
      decide,
      "o modelo foi consultado sem saber se o operador desligou o interruptor",
    ).not.toHaveBeenCalled();
    expect(result).toEqual({
      type: "ai_decide",
      status: "skipped",
      detail: { reason: REASON_ILEGIVEL },
    });
  });
});

describe("engine pre-check (postponeUntil) with the switch", () => {
  const ADIA_UNTIL = "2026-10-07T09:00:00.000Z";
  const postpone = vi.fn(async () => ADIA_UNTIL);


  registerAction({
    type: "teste_janela_do_interruptor",
    postponeUntil: postpone,
    execute: async () => ({ type: "teste_janela_do_interruptor", status: "success" }),
  });
  const CONFIG_WITH_WINDOW = {
    ...CONFIG,
    opcoes: [
      CONFIG.opcoes[0],
      { id: "janela", rotulo: "Ação com janela", acao: { type: "teste_janela_do_interruptor", config: {} } },
    ],
  };

  beforeEach(() => postpone.mockClear());

  it("OFF: does not postpone the event for a step that will not run", async () => {
    const until = await executor().postponeUntil!(
      ctx(adminWithSettings(SETTINGS_DISABLED)),
      structuredClone(CONFIG_WITH_WINDOW),
    );

    expect(until).toBeNull();
    expect(postpone, "com o freio desligado a janela da ação-alvo nem é consultada").not.toHaveBeenCalled();
  });

  it("UNLEGIBLE: the windows are still valid — never send outside the window", async () => {
    const until = await executor().postponeUntil!(ctx(adminWithError), structuredClone(CONFIG_WITH_WINDOW));

    expect(until).toBe(ADIA_UNTIL);
    expect(postpone).toHaveBeenCalledTimes(1);
    expect(decide, "adiado não pode gastar token").not.toHaveBeenCalled();
  });
});
