import { describe, expect, it } from "vitest";

import {
  LIMITE_DE_LINHAS,
  montarRelatorioComercial,
  type NegocioBruto,
  type RelatorioComercial,
} from "./comercial";
import { janelaDoRelatorio } from "./janela";

const WINDOW_SEPTEMBER = janelaDoRelatorio("2026-09-01", "2026-09-30", "UTC");

function deal(patch: Partial<NegocioBruto> & { id: string }): NegocioBruto {
  return {
    status: "won",
    value_cents: 10_000,
    currency: "BRL",
    contact_id: null,
    tags: [],
    closed_at: "2026-09-10T12:00:00.000Z",
    ...patch,
  };
}

function mount(
  deals: NegocioBruto[],
  window: RelatorioComercial["janela"] = WINDOW_SEPTEMBER,
): RelatorioComercial {
  return montarRelatorioComercial({
    negocios: deals,
    moedaDaOrganizacao: "BRL",
    janela: window,
  });
}

describe("(a) Period revenue", () => {
  it("Sums only won deals within the window; null adds 0 without becoming a zero-value sale", () => {
    const report = mount([
      deal({ id: "ganho", value_cents: 25_000, contact_id: "c1" }),
      deal({ id: "ganho-sem-valor", value_cents: null, contact_id: "c1" }),
      deal({ id: "perdido", status: "lost", value_cents: 999_999 }),
      deal({ id: "aberto", status: "open", value_cents: 888_888 }),
      deal({ id: "ganho-fora", value_cents: 777_777, closed_at: "2026-08-31T23:59:59.000Z" }),
    ]);

    expect(report.clientes).toEqual([{ contact_id: "c1", centavos: 25_000, negocios: 2 }]);
    expect(report.negocios_ganhos).toBe(2);
    expect(report.negocios_sem_valor).toBe(1);
    expect(report.sem_dados).toBe(false);
    expect(report.nota).toContain("deal(s) won in the period without an amount filled in add up to 0.00 — it isn't a zero sale, it's a missing amount.");
  });

  it("Negative or invalid values do not reduce revenue", () => {
    const reportLocal = mount([
      deal({ id: "ok", value_cents: 10_000, tags: ["plano"] }),
      deal({ id: "estragado", value_cents: -5_000, tags: ["plano"] }),
      deal({ id: "nan", value_cents: Number.NaN, tags: ["plano"] }),
    ]);

    expect(reportLocal.tags).toEqual([{ tag: "plano", centavos: 10_000, negocios: 3 }]);
    expect(reportLocal.negocios_ganhos).toBe(3);
  });

  it("Other-currency deals are excluded from both rankings and COUNTED", () => {
    const reportLocal2 = mount([
      deal({ id: "brl", value_cents: 10_000, contact_id: "c1", tags: ["plano"] }),
      deal({
        id: "usd",
        value_cents: 20_000,
        currency: "USD",
        contact_id: "c2",
        tags: ["plano"],
      }),
    ]);

    expect(reportLocal2.negocios_ganhos).toBe(1);
    expect(reportLocal2.excluidos.outra_moeda).toBe(1);
    expect(reportLocal2.tags).toEqual([{ tag: "plano", centavos: 10_000, negocios: 1 }]);
    expect(reportLocal2.clientes.map((c) => c.contact_id)).toEqual(["c1"]);
    expect(reportLocal2.nota).toContain("deal(s) won in another currency were left out:");
  });
});

describe("(b) Tags and customers with deterministic tie-breaking", () => {
  it("Tags: cents descending, deals descending, tag ascending", () => {
    const reportLocal3 = mount([
      deal({ id: "1", value_cents: 5_000, tags: ["beta"] }),
      deal({ id: "2", value_cents: 5_000, tags: ["alfa"] }),
      deal({ id: "3", value_cents: 9_000, tags: ["gama"] }),
      deal({ id: "4", value_cents: 7_000, tags: ["alfa"] }),
    ]);

    expect(reportLocal3.tags).toEqual([
      { tag: "alfa", centavos: 12_000, negocios: 2 },
      { tag: "gama", centavos: 9_000, negocios: 1 },
      { tag: "beta", centavos: 5_000, negocios: 1 },
    ]);
    expect(reportLocal3.total_etiquetagens).toBe(4);
  });

  it("Tags normalize case/spaces and count each tag once per deal", () => {
    const reportLocal4 = mount([
      deal({ id: "1", value_cents: 3_000, tags: [" Cliente ", "cliente", ""] }),
    ]);

    expect(reportLocal4.tags).toEqual([{ tag: "cliente", centavos: 3_000, negocios: 1 }]);
    expect(reportLocal4.total_etiquetagens).toBe(1);
  });

  it("Customers: cents descending, deals descending, contact_id ascending", () => {
    const reportLocal5 = mount([
      deal({ id: "1", value_cents: 5_000, contact_id: "c2" }),
      deal({ id: "2", value_cents: 5_000, contact_id: "c1" }),
      deal({ id: "3", value_cents: 8_000, contact_id: "c3" }),
      deal({ id: "4", value_cents: 0, contact_id: "sem-valor" }),
    ]);

    expect(reportLocal5.clientes).toEqual([
      { contact_id: "c3", centavos: 8_000, negocios: 1 },
      { contact_id: "c1", centavos: 5_000, negocios: 1 },
      { contact_id: "c2", centavos: 5_000, negocios: 1 },
      { contact_id: "sem-valor", centavos: 0, negocios: 1 },
    ]);
  });

  it("A won deal without contact is excluded from customers and counted", () => {
    const reportLocal6 = mount([
      deal({ id: "1", value_cents: 5_000, contact_id: null }),
      deal({ id: "2", value_cents: 5_000, contact_id: "c1" }),
    ]);

    expect(reportLocal6.clientes.map((c) => c.contact_id)).toEqual(["c1"]);
    expect(reportLocal6.negocios_sem_contato).toBe(1);
    expect(reportLocal6.negocios_ganhos).toBe(2);
  });

  it("The LIST is capped at 10 rows while win counts include all deals", () => {
    const dealsLocal = Array.from({ length: LIMITE_DE_LINHAS + 3 }, (_, i) =>
      deal({
        id: `n${i}`,
        value_cents: 1_000,
        contact_id: `contato-${String(i).padStart(2, "0")}`,
      }),
    );
    const reportLocal7 = mount(dealsLocal);

    expect(reportLocal7.clientes).toHaveLength(LIMITE_DE_LINHAS);
    expect(reportLocal7.negocios_ganhos).toBe(LIMITE_DE_LINHAS + 3);
  });
});

describe("(c) Period without won deals", () => {
  it("Returns explicit zero, empty lists and a reason without throwing", () => {
    const reportLocal8 = mount([]);

    expect(reportLocal8.negocios_ganhos).toBe(0);
    expect(reportLocal8.tags).toEqual([]);
    expect(reportLocal8.clientes).toEqual([]);
    expect(reportLocal8.total_etiquetagens).toBe(0);
    expect(reportLocal8.sem_dados).toBe(true);
    expect(reportLocal8.motivo).toBe("nenhum_negocio_ganho_no_periodo");
    expect(reportLocal8.nota).toBeNull();
  });

  it("All wins outside the window also mean an empty period", () => {
    const reportLocal9 = mount([
      deal({ id: "antes", closed_at: "2026-08-31T23:59:59.000Z" }),
      deal({ id: "depois", closed_at: "2026-10-01T00:00:00.000Z" }),
    ]);

    expect(reportLocal9.sem_dados).toBe(true);
    expect(reportLocal9.negocios_ganhos).toBe(0);
  });
});

describe("No second revenue total", () => {
  it("Response contains only ranking rows, not a sales total", () => {
    const reportLocal10 = mount([deal({ id: "1", contact_id: "c1", tags: ["plano"] })]);

    expect(reportLocal10).not.toHaveProperty("faturamento_centavos");
  });
});

describe("(d) Civil day uses the organization timezone", () => {
  const instant = "2026-09-01T02:30:00.000Z";

  it("São Paulo: 02:30Z on day 1 still belongs to day 31", () => {
    const augustSp = janelaDoRelatorio("2026-08-01", "2026-08-31", "America/Sao_Paulo");
    const septemberSp = janelaDoRelatorio("2026-09-01", "2026-09-30", "America/Sao_Paulo");

    expect(augustSp.from).toBe("2026-08-01T03:00:00.000Z");
    expect(augustSp.to).toBe("2026-09-01T03:00:00.000Z");

    const inAugust = mount([deal({ id: "noite", closed_at: instant })], augustSp);
    const inSeptember = mount([deal({ id: "noite", closed_at: instant })], septemberSp);

    expect(inAugust.negocios_ganhos).toBe(1);
    expect(inSeptember.negocios_ganhos).toBe(0);
  });

  it("UTC: the same instant is already day 1", () => {
    const other = mount(
      [deal({ id: "noite", closed_at: instant })],
      janelaDoRelatorio("2026-09-01", "2026-09-30", "UTC"),
    );
    expect(other.negocios_ganhos).toBe(1);
  });

  it("Next-day midnight is not counted twice", () => {
    const end = "2026-09-01T00:00:00.000Z";
    const august = mount([deal({ id: "exato", closed_at: end })], janelaDoRelatorio("2026-08-01", "2026-08-31", "UTC"));
    const september = mount([deal({ id: "exato", closed_at: end })], janelaDoRelatorio("2026-09-01", "2026-09-30", "UTC"));

    expect(august.negocios_ganhos).toBe(0);
    expect(september.negocios_ganhos).toBe(1);
  });
});
