import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/agent-engine/agent/decisao-de-acao", () => ({ decidirAcao: vi.fn() }));

import { getAction, registerAction } from "@/lib/automation/actions";
import type { ActionCtx } from "@/lib/automation/types";
import { decidirAcao } from "@/lib/agent-engine/agent/decisao-de-acao";

import "@/lib/automation/actions/ai-decide";

import { lerMapaDeMotivos } from "./helpers/motivos-de-parada";

const decidir = vi.mocked(decidirAcao);

const ORG = "11111111-1111-4111-8111-111111111111";
const REGRA = "22222222-2222-4222-8222-222222222222";
const MOTIVO = "ai_decide_desligado_na_empresa";
const MOTIVO_ILEGIVEL = "ai_decide_interruptor_ilegivel";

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

function adminComSettings(settings: unknown): ActionCtx["admin"] {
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
    ruleId: REGRA,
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

/** O settings de uma empresa que DESLIGOU o freio. */
const SETTINGS_DESLIGADO = { automacoes: { ai_decide: false } };

beforeEach(() => {
  decidir.mockReset();
  // Se o freio falhar e a chamada acontecer, é isto que o teste precisa ver.
  decidir.mockResolvedValue({ ok: false, motivo: "resposta_vazia" });
});

describe("interruptor da empresa DESLIGADO: o modelo não é consultado", () => {
  it("não chama o modelo nenhuma vez e o run grava o motivo do freio", async () => {
    const resultado = await executor().execute(
      ctx(adminComSettings(SETTINGS_DESLIGADO)),
      structuredClone(CONFIG),
    );

    expect(
      decidir,
      "o modelo foi consultado com o interruptor da empresa desligado",
    ).not.toHaveBeenCalled();
    expect(resultado).toEqual({
      type: "ai_decide",
      status: "skipped",
      detail: { reason: MOTIVO },
    });
  });

});

describe("interruptor da empresa LIGADO (controle positivo)", () => {
  it("chama o modelo — sem este caso, o vermelho de cima não provaria nada", async () => {
    const resultado = await executor().execute(
      ctx(adminComSettings({ automacoes: { ai_decide: true } })),
      structuredClone(CONFIG),
    );

    expect(decidir, "com o interruptor ligado o modelo tem de ser consultado").toHaveBeenCalledTimes(1);
    // O mock devolveu resposta inválida de propósito: nada além da chamada é
    // medido aqui, e a ação-alvo não roda sem escolha.
    expect(resultado.status).toBe("failed");
    expect(resultado.detail).toEqual({ reason: "resposta_vazia" });
  });

  it("sem a chave gravada, o padrão é LIGADO — regra do #2228 segue decidindo", async () => {
    await executor().execute(ctx(adminComSettings({})), structuredClone(CONFIG));

    expect(decidir, "settings sem a chave tem de manter o padrão ligado").toHaveBeenCalledTimes(1);
  });
});

/** Leitura que devolve `error` do supabase (rede, permissão). */
const adminComErro = {
  from() {
    const b: Record<string, unknown> = {};
    b.select = () => b;
    b.eq = () => b;
    b.maybeSingle = async () => ({ data: null, error: { message: "rede" } });
    return b;
  },
} as unknown as ActionCtx["admin"];

/** Client sem `from`: a leitura LANÇA, e o leitor converte em "não deu para saber". */
const adminQueLanca = {} as ActionCtx["admin"];

describe("interruptor da empresa ILEGÍVEL: na dúvida sobre agir, não age", () => {
  it.each([
    ["erro devolvido pela leitura", adminComErro],
    ["exceção na leitura", adminQueLanca],
  ])("%s: não consulta o modelo e grava um motivo PRÓPRIO", async (_caso, admin) => {
    const resultado = await executor().execute(ctx(admin), structuredClone(CONFIG));

    expect(
      decidir,
      "o modelo foi consultado sem saber se o operador desligou o interruptor",
    ).not.toHaveBeenCalled();
    expect(resultado).toEqual({
      type: "ai_decide",
      status: "skipped",
      detail: { reason: MOTIVO_ILEGIVEL },
    });
  });
});

describe("pré-checagem do motor (postponeUntil) com o interruptor", () => {
  const ADIA_ATE = "2026-10-07T09:00:00.000Z";
  const postpone = vi.fn(async () => ADIA_ATE);
  // Tipo próprio deste arquivo: o registro é um mapa só, sem remoção, e não
  // pode trocar o executor de uma ação real.
  registerAction({
    type: "teste_janela_do_interruptor",
    postponeUntil: postpone,
    execute: async () => ({ type: "teste_janela_do_interruptor", status: "success" }),
  });
  const CONFIG_COM_JANELA = {
    ...CONFIG,
    opcoes: [
      CONFIG.opcoes[0],
      { id: "janela", rotulo: "Ação com janela", acao: { type: "teste_janela_do_interruptor", config: {} } },
    ],
  };

  beforeEach(() => postpone.mockClear());

  it("DESLIGADO: não adia o evento por um passo que não vai rodar", async () => {
    const ate = await executor().postponeUntil!(
      ctx(adminComSettings(SETTINGS_DESLIGADO)),
      structuredClone(CONFIG_COM_JANELA),
    );

    expect(ate).toBeNull();
    expect(postpone, "com o freio desligado a janela da ação-alvo nem é consultada").not.toHaveBeenCalled();
  });

  it("ILEGÍVEL: as janelas seguem valendo — nunca manda fora da janela", async () => {
    const ate = await executor().postponeUntil!(ctx(adminComErro), structuredClone(CONFIG_COM_JANELA));

    expect(ate).toBe(ADIA_ATE);
    expect(postpone).toHaveBeenCalledTimes(1);
    expect(decidir, "adiado não pode gastar token").not.toHaveBeenCalled();
  });
});
