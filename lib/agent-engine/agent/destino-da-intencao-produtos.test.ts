import { beforeEach, describe, expect, it, vi } from "vitest";

import type { HandlerCtx } from "@/lib/api/handlers/types";
import { ApiError } from "@/lib/api/types";

vi.mock("@/lib/leads/transfere-para-o-funil", () => ({
  COLUNAS_DA_ORIGEM: "id, pipeline_id, status, contact_id",
  transfereParaOFunil: vi.fn(async () => ({ ok: true, clone: { id: "clone-1" } })),
}));
vi.mock("@/lib/leads/abre-card-adicional", () => ({
  abreCardAdicionalNoFunil: vi.fn(async () => ({ ok: true, card: { id: "card-novo" } })),
}));

import { abreCardAdicionalNoFunil } from "@/lib/leads/abre-card-adicional";
import { transfereParaOFunil } from "@/lib/leads/transfere-para-o-funil";

import { aplicaDestinoDaIntencao, funisDeProdutoDoRoteador } from "./destino-da-intencao";

const transfer = vi.mocked(transfereParaOFunil);
const openAdditional = vi.mocked(abreCardAdicionalNoFunil);

const RECEPTION = "pipe-recepcao";
const INVESTMENTS = "pipe-investimentos";
const CONSORTIUM = "pipe-consorcio";
const PRODUCTS = [INVESTMENTS, CONSORTIUM];

const handlerCtx: HandlerCtx = {
  organization_id: "org-1",
  actor: { type: "ai_agent", id: "job-1", role: "ai_operator", agent_id: "agent-x" },
  requestId: "job-1",
};

function deal(id: string, pipeline: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    organization_id: "org-1",
    pipeline_id: pipeline,
    status: "open",
    contact_id: "c1",
    last_activity_at: "2026-10-04T12:00:00+00:00",
    created_at: "2026-10-01T12:00:00+00:00",
    title: "Maria",
    description: null,
    value_cents: null,
    currency: "BRL",
    owner_user_id: null,
    owner_agent_id: null,
    expected_close_date: null,
    tags: [],
    source: null,
    custom_fields: {},
    source_metadata: {},
    ...extra,
  };
}

type Contato = { is_blocked: boolean; is_anonymized: boolean } | null;

function admin({
  abertos: open = [],
  historico: history = [],
  contato: contact = { is_blocked: false, is_anonymized: false },
}: {
  abertos?: unknown[];
  historico?: Array<{ pipeline_id: string }>;
  contato?: Contato;
}) {
  const notices: Record<string, unknown>[] = [];
  const filtersOfContact: Array<[string, unknown]> = [];
  const from = (table: string) => {
    if (table === "contacts") {
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = (column: string, value: unknown) => {
        filtersOfContact.push([column, value]);
        return chain;
      };
      chain.maybeSingle = async () => ({ data: contact, error: null });
      return chain;
    }
    if (table === "organizations") {
      return {
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { locale: null }, error: null }) }) }),
      };
    }
    if (table === "agent_inbox_items") {
      const chainLocal: Record<string, unknown> = {};
      for (const name of ["select", "eq", "limit"]) chainLocal[name] = () => chainLocal;
      chainLocal.maybeSingle = async () => ({ data: null, error: null });
      chainLocal.insert = (row: Record<string, unknown>) => {
        notices.push(row);
        return { error: null };
      };
      return chainLocal;
    }
    let usedIn = false;
    const filters: Record<string, unknown> = {};
    const chainLocal2: Record<string, unknown> = {};
    chainLocal2.select = () => chainLocal2;
    chainLocal2.eq = (columnLocal: string, valueLocal: unknown) => {
      filters[columnLocal] = valueLocal;
      return chainLocal2;
    };
    chainLocal2.limit = () => chainLocal2;
    chainLocal2.in = () => {
      usedIn = true;
      return chainLocal2;
    };
    chainLocal2.then = (resolve: (v: unknown) => unknown) => {
      if (filters.status === "open") return resolve({ data: open, error: null });
      if (usedIn) return resolve({ data: history, error: null });
      const inPipeline = history.filter((rowLocal) => rowLocal.pipeline_id === filters.pipeline_id);
      return resolve({ data: inPipeline, error: null });
    };
    return chainLocal2;
  };
  return { cliente: { from } as never, avisos: notices, filtrosDoContato: filtersOfContact };
}

function deps(customer: never, destination: string, extra: Record<string, unknown> = {}) {
  return {
    admin: customer,
    organizationId: "org-1",
    contactId: "c1",
    destinoPipelineId: destination,
    destinoStageId: "stage-conversando",
    handlerCtx,
    funisDeProduto: PRODUCTS,
    ...extra,
  };
}

beforeEach(() => {
  transfer.mockClear();
  openAdditional.mockClear();
});

describe("a customer discussing another product gets an additional card", () => {
  it("Investments → Consortium: opens a consortium card without closing investments", async () => {
    const { cliente: customerLocal } = admin({ abertos: [deal("lead-inv", INVESTMENTS)] });

    const r = await aplicaDestinoDaIntencao(deps(customerLocal, CONSORTIUM));

    expect(r.status).toBe("card_adicional");
    expect(r.origemId).toBe("lead-inv");
    expect(r.cloneId).toBe("card-novo");
    expect(openAdditional).toHaveBeenCalledTimes(1);
    expect(openAdditional.mock.calls[0]![3]).toMatchObject({ id: "lead-inv", pipeline_id: INVESTMENTS });
    expect(openAdditional.mock.calls[0]![4]).toBe(CONSORTIUM);
    expect(openAdditional.mock.calls[0]![5]).toBe("stage-conversando");

    expect(transfer).not.toHaveBeenCalled();
  });

  it("Consortium → Investments: opens an investments card without closing consortium", async () => {
    const { cliente: customerLocal2 } = admin({ abertos: [deal("lead-con", CONSORTIUM)] });

    const r = await aplicaDestinoDaIntencao(deps(customerLocal2, INVESTMENTS));

    expect(r.status).toBe("card_adicional");
    expect(r.origemId).toBe("lead-con");
    expect(openAdditional).toHaveBeenCalledTimes(1);
    expect(openAdditional.mock.calls[0]![3]).toMatchObject({ id: "lead-con", pipeline_id: CONSORTIUM });
    expect(openAdditional.mock.calls[0]![4]).toBe(INVESTMENTS);
    expect(transfer).not.toHaveBeenCalled();
  });

  it("both products already have open cards → no action in either direction (idempotent)", async () => {
    const two = [deal("lead-inv", INVESTMENTS), deal("lead-con", CONSORTIUM)];

    const forConsortium = await aplicaDestinoDaIntencao(deps(admin({ abertos: two }).cliente, CONSORTIUM));
    const forInvestments = await aplicaDestinoDaIntencao(deps(admin({ abertos: two }).cliente, INVESTMENTS));

    expect(forConsortium.status).toBe("destino_ocupado");
    expect(forInvestments.status).toBe("destino_ocupado");
    expect(openAdditional).not.toHaveBeenCalled();
    expect(transfer).not.toHaveBeenCalled();
  });

  it("a second message on the same subject opens no new card; already at destination", async () => {
    const { cliente: customerLocal3 } = admin({ abertos: [deal("lead-con", CONSORTIUM)] });

    const r = await aplicaDestinoDaIntencao(deps(customerLocal3, CONSORTIUM));

    expect(r.status).toBe("ja_no_destino");
    expect(openAdditional).not.toHaveBeenCalled();
  });
});

describe("the ENTRY pipeline card is still transferred", () => {
  it("Reception → Investments and Reception → Consortium transfer instead of opening an extra card", async () => {
    await aplicaDestinoDaIntencao(deps(admin({ abertos: [deal("lead-r", RECEPTION)] }).cliente, INVESTMENTS));
    await aplicaDestinoDaIntencao(deps(admin({ abertos: [deal("lead-r", RECEPTION)] }).cliente, CONSORTIUM));

    expect(transfer).toHaveBeenCalledTimes(2);
    expect(transfer.mock.calls[0]![4]).toBe(INVESTMENTS);
    expect(transfer.mock.calls[1]![4]).toBe(CONSORTIUM);
    expect(openAdditional).not.toHaveBeenCalled();
  });

  it("entry and other-product cards open → transfers ENTRY and keeps the product card", async () => {
    const { cliente: customerLocal4 } = admin({
      abertos: [deal("lead-con", CONSORTIUM), deal("lead-r", RECEPTION)],
    });

    const r = await aplicaDestinoDaIntencao(deps(customerLocal4, INVESTMENTS));

    expect(r.status).toBe("transferido");
    expect(r.origemId).toBe("lead-r");
    expect(transfer.mock.calls[0]![3]).toMatchObject({ id: "lead-r", pipeline_id: RECEPTION });
    expect(openAdditional).not.toHaveBeenCalled();
  });

  it("without a product pipeline list, retains previous routing: every change is a transfer", async () => {
    const { cliente: customerLocal5 } = admin({ abertos: [deal("lead-inv", INVESTMENTS)] });

    const r = await aplicaDestinoDaIntencao(deps(customerLocal5, CONSORTIUM, { funisDeProduto: undefined }));

    expect(r.status).toBe("transferido");
    expect(openAdditional).not.toHaveBeenCalled();
  });
});

describe("customer who ALREADY BOUGHT a product (won card, none open)", () => {
  it("won Consortium → discusses Investments: creates an investments card", async () => {
    const won = deal("lead-con-ganho", CONSORTIUM, { status: "won" });
    const { cliente: customerLocal6 } = admin({ abertos: [], historico: [won] });

    const r = await aplicaDestinoDaIntencao(deps(customerLocal6, INVESTMENTS));

    expect(r.status).toBe("card_adicional");
    expect(openAdditional.mock.calls[0]![3]).toMatchObject({ id: "lead-con-ganho" });
    expect(openAdditional.mock.calls[0]![4]).toBe(INVESTMENTS);
  });

  it("won Investments → discusses Consortium: the mirror case", async () => {
    const wonLocal = deal("lead-inv-ganho", INVESTMENTS, { status: "won" });
    const { cliente: customerLocal7 } = admin({ abertos: [], historico: [wonLocal] });

    const r = await aplicaDestinoDaIntencao(deps(customerLocal7, CONSORTIUM));

    expect(r.status).toBe("card_adicional");
    expect(openAdditional.mock.calls[0]![4]).toBe(CONSORTIUM);
  });

  it("any-status card already AT destination → does not open another on every message", async () => {
    const { cliente: customerLocal8 } = admin({
      abertos: [],
      historico: [
        deal("lead-con-ganho", CONSORTIUM, { status: "won" }),
        deal("lead-inv-perdido", INVESTMENTS, { status: "lost" }),
      ],
    });

    const r = await aplicaDestinoDaIntencao(deps(customerLocal8, INVESTMENTS));

    expect(r.status).toBe("sem_negocio");
    expect(openAdditional).not.toHaveBeenCalled();
  });

  it("only a LOST card in another product → not a customer; opens nothing", async () => {
    const { cliente: customerLocal9 } = admin({
      abertos: [],
      historico: [deal("lead-con-perdido", CONSORTIUM, { status: "lost" })],
    });

    const r = await aplicaDestinoDaIntencao(deps(customerLocal9, INVESTMENTS));

    expect(r.status).toBe("sem_negocio");
    expect(openAdditional).not.toHaveBeenCalled();
  });

  it("no cards in product pipelines → sem_negocio, as before", async () => {
    const { cliente: customerLocal10 } = admin({ abertos: [], historico: [] });

    const r = await aplicaDestinoDaIntencao(deps(customerLocal10, INVESTMENTS));

    expect(r.status).toBe("sem_negocio");
  });

  it("no product pipeline list → does not query history; previous behavior", async () => {
    const { cliente: customerLocal11 } = admin({ abertos: [], historico: [deal("x", CONSORTIUM, { status: "won" })] });

    const r = await aplicaDestinoDaIntencao(deps(customerLocal11, INVESTMENTS, { funisDeProduto: [] }));

    expect(r.status).toBe("sem_negocio");
    expect(openAdditional).not.toHaveBeenCalled();
  });
});

describe("additional card rejection matches transfer rejection", () => {
  it("required-field rule THROWS → rejects, warns in Central, preserves source card", async () => {
    openAdditional.mockRejectedValueOnce(
      new ApiError(422, "required_fields_missing", { faltando: [] }, "job-1", "Preencha os campos"),
    );
    const { cliente: customerLocal12, avisos: noticesLocal } = admin({ abertos: [deal("lead-con", CONSORTIUM)] });

    const r = await aplicaDestinoDaIntencao(deps(customerLocal12, INVESTMENTS));

    expect(r.status).toBe("recusado");
    expect(r.error).toBe("required_fields_missing");
    expect(r.origemId).toBe("lead-con");
    expect(noticesLocal).toHaveLength(1);
    expect(noticesLocal[0]).toMatchObject({ ref_kind: "lead", ref_id: "lead-con" });
  });

  it("non-throwing rejection ({ok:false}) also opens the warning", async () => {
    openAdditional.mockResolvedValueOnce({ ok: false, error: "stage_pipeline_mismatch" });
    const { cliente: customerLocal13, avisos: noticesLocal2 } = admin({ abertos: [deal("lead-con", CONSORTIUM)] });

    const r = await aplicaDestinoDaIntencao(deps(customerLocal13, INVESTMENTS));

    expect(r.status).toBe("recusado");
    expect(noticesLocal2).toHaveLength(1);
  });

  it("failures unrelated to the rule propagate without a warning", async () => {
    openAdditional.mockRejectedValueOnce(new Error("banco fora"));
    const { cliente: customerLocal14, avisos: noticesLocal3 } = admin({ abertos: [deal("lead-con", CONSORTIUM)] });

    await expect(aplicaDestinoDaIntencao(deps(customerLocal14, INVESTMENTS))).rejects.toThrow("banco fora");
    expect(noticesLocal3).toHaveLength(0);
  });
});

describe("funisDeProdutoDoRoteador", () => {
  function read(reply: { data: unknown; error: unknown }) {
    const filtersLocal: Array<[string, unknown]> = [];
    const chainLocal3: Record<string, unknown> = {};
    chainLocal3.select = () => chainLocal3;
    chainLocal3.eq = (columnLocal2: string, valueLocal2: unknown) => {
      filtersLocal.push([columnLocal2, valueLocal2]);
      return chainLocal3;
    };
    chainLocal3.not = () => chainLocal3;
    chainLocal3.then = (resolve: (v: unknown) => unknown) => resolve(reply);
    return { cliente: { from: () => chainLocal3 } as never, filtros: filtersLocal };
  }

  it("returns each intent destination once, filtering by organization and router", async () => {
    const { cliente: customerLocal15, filtros: filtersLocal2 } = read({
      data: [{ pipeline_id: INVESTMENTS }, { pipeline_id: CONSORTIUM }, { pipeline_id: INVESTMENTS }],
      error: null,
    });

    const pipelines = await funisDeProdutoDoRoteador(customerLocal15, "org-1", "router-1");

    expect(pipelines).toEqual([INVESTMENTS, CONSORTIUM]);
    expect(filtersLocal2).toContainEqual(["organization_id", "org-1"]);
    expect(filtersLocal2).toContainEqual(["router_id", "router-1"]);
  });

  it("failed read → empty list: previous behavior, never opens a card by mistake", async () => {
    const { cliente: customerLocal16 } = read({ data: null, error: { message: "falhou" } });

    expect(await funisDeProdutoDoRoteador(customerLocal16, "org-1", "router-1")).toEqual([]);
  });
});

describe("both additional-card guards (#2799, decision of 14/10)", () => {
  it("open Consortium card and already WON Investments → discussing Investments opens no new sales card", async () => {
    const { cliente: customerLocal17 } = admin({
      abertos: [deal("lead-con", CONSORTIUM)],
      historico: [deal("lead-inv-ganho", INVESTMENTS, { status: "won" })],
    });

    const r = await aplicaDestinoDaIntencao(deps(customerLocal17, INVESTMENTS));

    expect(r.status).toBe("ja_passou_pelo_destino");
    expect(r.origemId).toBe("lead-inv-ganho");
    expect(openAdditional).not.toHaveBeenCalled();
    expect(transfer).not.toHaveBeenCalled();
  });

  it("open Consortium card and LOST Investments → still opens nothing, as in the no-open-card branch", async () => {
    const { cliente: customerLocal18 } = admin({
      abertos: [deal("lead-con", CONSORTIUM)],
      historico: [deal("lead-inv-perdido", INVESTMENTS, { status: "lost" })],
    });

    const r = await aplicaDestinoDaIntencao(deps(customerLocal18, INVESTMENTS));

    expect(r.status).toBe("ja_passou_pelo_destino");
    expect(openAdditional).not.toHaveBeenCalled();
  });

  it("BLOCKED contact who bought another product → no new card", async () => {
    const { cliente: customerLocal19, filtrosDoContato: filtersOfContactLocal } = admin({
      abertos: [],
      historico: [deal("lead-inv-ganho", INVESTMENTS, { status: "won" })],
      contato: { is_blocked: true, is_anonymized: false },
    });

    const r = await aplicaDestinoDaIntencao(deps(customerLocal19, CONSORTIUM));

    expect(r.status).toBe("contato_bloqueado");
    expect(openAdditional).not.toHaveBeenCalled();

    expect(filtersOfContactLocal).toContainEqual(["organization_id", "org-1"]);
    expect(filtersOfContactLocal).toContainEqual(["id", "c1"]);
  });

  it("ANONYMIZED contact with another product's open card → no new card", async () => {
    const { cliente: customerLocal20 } = admin({
      abertos: [deal("lead-con", CONSORTIUM)],
      contato: { is_blocked: false, is_anonymized: true },
    });

    const r = await aplicaDestinoDaIntencao(deps(customerLocal20, INVESTMENTS));

    expect(r.status).toBe("contato_bloqueado");
    expect(openAdditional).not.toHaveBeenCalled();
  });

  it("contact absent from the organization → opens nothing (fails closed)", async () => {
    const { cliente: customerLocal21 } = admin({ abertos: [deal("lead-con", CONSORTIUM)], contato: null });

    const r = await aplicaDestinoDaIntencao(deps(customerLocal21, INVESTMENTS));

    expect(r.status).toBe("contato_bloqueado");
    expect(openAdditional).not.toHaveBeenCalled();
  });

  it("contact guard does not affect entry-pipeline transfers; previous behavior", async () => {
    const { cliente: customerLocal22 } = admin({
      abertos: [deal("lead-r", RECEPTION)],
      contato: { is_blocked: true, is_anonymized: false },
    });

    const r = await aplicaDestinoDaIntencao(deps(customerLocal22, INVESTMENTS));

    expect(r.status).toBe("transferido");
  });
});
