import { cleanup, render, screen } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { IdiomaProvider } from "@/lib/i18n/IdiomaProvider";

import { MetaDoMesPanel, type MetaDaEmpresa } from "@/app/app/metrics/_components/MetaDoMesPanel";
import type { ValoresDoPeriodo } from "@/lib/metrics/valores-do-periodo";

afterEach(cleanup);

const COMPANY: MetaDaEmpresa = {
  id: "m1",
  escopo: "empresa",
  pipeline_id: null,
  pipeline_nome: null,
  alvo: 10,
  realizado: 3,
  percentual: 30,
  falta: 7,
  atingida: false,
};

function withIdioma(inValue: ReactNode, locale: "pt-BR" | "es" = "pt-BR") {
  return render(createElement(IdiomaProvider, { locale, children: inValue }));
}

function values(parcial: Partial<ValoresDoPeriodo> = {}): ValoresDoPeriodo {
  return {
    base: "Negócios GANHOS com `closed_at` dentro da janela.",
    moeda: "BRL",
    moeda_mista: false,
    unico: { centavos: 300_000, negocios: 2 },
    recorrente_mensal: { centavos: 50_000, negocios: 1 },
    negocios_com_recorrencia: 1,
    por_moeda: [
      {
        moeda: "BRL",
        unico_centavos: 300_000,
        recorrente_mensal_centavos: 50_000,
        negocios: 2,
        negocios_com_recorrencia: 1,
      },
    ],
    truncado: false,
    nota: null,
    ...parcial,
  };
}

function renderLocal(props: Partial<Parameters<typeof MetaDoMesPanel>[0]> = {}) {
  return render(
    createElement(MetaDoMesPanel, {
      estado: "ok",
      periodo: "2026-09-01",
      metas: [COMPANY],
      podeConfigurar: true,
      ...props,
    } as Parameters<typeof MetaDoMesPanel>[0]),
  );
}

describe("MetaDoMesPanel", () => {
  it("shows the four numbers: accomplished, target, percentage and how much is left", () => {
    const { container } = renderLocal();
    expect(container.querySelector('[data-meta="realizado"]')?.textContent).toBe("3");
    expect(container.querySelector('[data-meta="alvo"]')?.textContent).toBe("10");
    expect(container.querySelector('[data-meta="percentual"]')?.textContent).toBe("30%");
    expect(container.querySelector('[data-meta="falta"]')?.textContent).toBe("7");
    expect(container.textContent).not.toContain("NaN");
    expect(container.textContent).toContain("09/2026");
  });

  it("the bar draws the percentage — the same design as the funnel card", () => {
    const { container } = renderLocal();
    const bar = container.querySelector('[data-meta="barra"]') as HTMLElement | null;
    expect(bar).not.toBeNull();
    expect(bar!.style.width).toBe("30%");
  });

  it("goal achieved: percentage above 100, zero to go and the bar does not exceed 100%", () => {
    const { container } = renderLocal({
      metas: [{ ...COMPANY, alvo: 2, realizado: 3, percentual: 150, falta: 0, atingida: true }],
    });
    expect(container.querySelector('[data-meta="percentual"]')?.textContent).toBe("150%");
    expect(container.querySelector('[data-meta="falta"]')).toBeNull();
    expect(container.textContent).toContain("Goal reached.");
    const bar = container.querySelector('[data-meta="barra"]') as HTMLElement | null;
    expect(bar!.style.width).toBe("100%");
  });

  it("no goal: explains and offers the registration door (never a silent zero)", () => {
    const { container } = renderLocal({ estado: "vazio", metas: [], periodo: null });
    expect(container.textContent).toContain("No goal registered for this month.");
    expect(container.textContent).toContain("Set the goal in Settings › Sales goal to see here how much has been done and how much is left.");
    expect(container.querySelector('[data-meta="realizado"]')).toBeNull();
    expect(container.querySelector('[data-meta="alvo"]')).toBeNull();
    const port = screen.getByRole("link", { name: "Set the goal" });
    expect(port.getAttribute("href")).toBe("/app/settings/metas");
  });

  it("without registration permission: says who sets the goal, without sending it to any door", () => {
    const { container } = renderLocal({
      estado: "vazio",
      metas: [],
      periodo: null,
      podeConfigurar: false,
    });
    expect(screen.queryByRole("link", { name: "Set the goal" })).toBeNull();
    expect(container.textContent).toContain("Only whoever manages the company sets the goal.");
  });

  it("loading: silhouette announces waiting instead of an empty dash", () => {
    const { container } = renderLocal({ estado: "carregando", metas: [], periodo: null });
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(container.querySelector('[data-meta="alvo"]')).toBeNull();
  });

  it("reading error: says it is a failure, not the absence of a goal", () => {
    const { container } = renderLocal({ estado: "erro", metas: [], periodo: null });
    expect(container.textContent).toContain("I couldn't load the monthly goal — this is a read failure, not the absence of a goal.");
    expect(container.textContent).not.toContain("Nenhuma meta cadastrada");
  });

  it("goal per funnel is labeled with the name of the funnel", () => {
    const { container } = renderLocal({
      metas: [{ ...COMPANY, escopo: "funil", pipeline_id: "f1", pipeline_nome: "Comercial" }],
    });
    expect(container.textContent).toContain("Comercial");
  });



  it("with recurrence: shows single sold and new recurrence side by side, never added together", () => {
    const { container } = renderLocal({ valores: values() });
    expect(container.querySelector('[data-valores="periodo"]')).not.toBeNull();
    expect(container.querySelector('[data-valores="unico"]')?.textContent).toContain("3.000,00");
    expect(
      container.querySelector('[data-valores="recorrente-mensal"]')?.textContent,
    ).toContain("500,00");
    expect(container.textContent).toContain("One-time sold");
    expect(container.textContent).toContain("New recurring (monthly)");
    expect(container.textContent).toContain("1 deal with recurring revenue");

    expect(container.textContent).not.toContain("3.500");
    expect(container.textContent).not.toContain("NaN");
  });

  it("organization without recurrence: nothing changes — the plot block doesn’t even appear", () => {
    const { container } = renderLocal({
      valores: values({
        unico: { centavos: 300_000, negocios: 1 },
        recorrente_mensal: { centavos: 0, negocios: 0 },
        negocios_com_recorrencia: 0,
        por_moeda: [
          {
            moeda: "BRL",
            unico_centavos: 300_000,
            recorrente_mensal_centavos: 0,
            negocios: 1,
            negocios_com_recorrencia: 0,
          },
        ],
      }),
    });
    expect(container.querySelector('[data-valores="periodo"]')).toBeNull();
    expect(container.textContent).not.toContain("Recorrência nova");
  });

  it("without the block in the answer (old org): the panel is exactly the same as before", () => {
    const { container } = renderLocal({ valores: null });
    expect(container.querySelector('[data-valores="periodo"]')).toBeNull();
    expect(container.querySelector('[data-meta="percentual"]')?.textContent).toBe("30%");
  });

  it("partial reading: declares that the plots are a floor", () => {
    const { container } = renderLocal({ valores: values({ truncado: true }) });
    expect(container.querySelector('[data-valores="piso"]')?.textContent).toContain(
      "Partial read:",
    );
  });

  it("different currency: one line per currency, because currency does not add up", () => {
    const { container } = renderLocal({
      valores: values({
        moeda: null,
        moeda_mista: true,
        unico: { centavos: null, negocios: 2 },
        recorrente_mensal: { centavos: null, negocios: 2 },
        negocios_com_recorrencia: 2,
        por_moeda: [
          {
            moeda: "BRL",
            unico_centavos: 300_000,
            recorrente_mensal_centavos: 50_000,
            negocios: 1,
            negocios_com_recorrencia: 1,
          },
          {
            moeda: "USD",
            unico_centavos: 100_000,
            recorrente_mensal_centavos: 20_000,
            negocios: 1,
            negocios_com_recorrencia: 1,
          },
        ],
      }),
    });
    const rows = container.querySelectorAll('[data-valores="moeda"]');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain("3.000,00");

    expect(rows[1]?.textContent).toContain("$1,000.00");
    expect(container.textContent).not.toContain("NaN");
  });

  it("stays English-only when the profile requests Spanish", () => {
    withIdioma(
      createElement(MetaDoMesPanel, {
        estado: "vazio",
        periodo: null,
        metas: [],
        podeConfigurar: true,
      }),
      "es",
    );
    expect(screen.getByText("Monthly goal")).toBeTruthy();
    expect(screen.getByText(/No goal registered/)).toBeTruthy();
  });
});
