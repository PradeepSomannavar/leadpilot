import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TabelaDeCampanhas } from "@/app/app/ads/meta/_components/TabelaDeCampanhas";
import { readRememberedSort } from "@/lib/plataformas-de-anuncio/meta/ordem-lembrada";
import { DEFAULT_ORDER } from "@/lib/plataformas-de-anuncio/meta/tabela-de-campanhas";
import type { CampaignRow } from "@/lib/plataformas-de-anuncio/types";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));

const KEY = "meta-ads:ordem-das-campanhas:v1";

function row(campaignId: string, createdIn: string, placement = "ACTIVE"): CampaignRow {
  return {
    campanhaId: campaignId,
    nome: campaignId,
    status: "ACTIVE",
    veiculacao: placement,
    objetivo: "OUTCOME_LEADS",
    criadaEm: createdIn,
    iniciadaEm: createdIn,
    resultado: { valor: null, custoPorResultado: null, indicador: null },
    gasto: 10,
    impressoes: 100,
    alcance: 80,
    cpm: 5,
    ctr: 1,
    connectRate: null,
    frequencia: 1.2,
    cpc: 0.5,
    hookRate: null,
    thruPlays: null,
  };
}

const ROWS = [
  row("Captação: janeiro", "2024-01-09T11:00:00+0000", "PAUSED"),
  row("Engajamento: Astra Mídia", "2026-08-14T09:31:10+0000"),
];

function selector(): HTMLSelectElement {
  return screen.getByLabelText("Sort by") as HTMLSelectElement;
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("the chosen ordering is remembered", () => {
  it("choose `Ativas primeiro`, disassembling and reassembling keeps the choice", () => {
    const first = render(<TabelaDeCampanhas linhas={ROWS} moeda="BRL" />);
    fireEvent.change(selector(), { target: { value: "status" } });
    expect(selector().value).toBe("status");
    first.unmount();

    render(<TabelaDeCampanhas linhas={ROWS} moeda="BRL" />);
    expect(selector().value).toBe("status");
  });

  it("without anything saved, opens in the default order", () => {
    render(<TabelaDeCampanhas linhas={ROWS} moeda="BRL" />);
    expect(selector().value).toBe("mais_recentes");

    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  it("unknown or corrupt value in storage falls into default order", () => {
    for (const lixo of ["mais_urgentes", "", "{", "null"]) {
      window.localStorage.setItem(KEY, lixo);
      const view = render(<TabelaDeCampanhas linhas={ROWS} moeda="BRL" />);
      expect(selector().value, `valor salvo: ${JSON.stringify(lixo)}`).toBe("mais_recentes");
      view.unmount();
    }
  });

  it("storage that launches does not break the screen: the exchange is valid in the session", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });

    render(<TabelaDeCampanhas linhas={ROWS} moeda="BRL" />);
    expect(selector().value).toBe("mais_recentes");

    fireEvent.change(selector(), { target: { value: "mais_antigas" } });
    expect(selector().value).toBe("mais_antigas");
  });

  it("the first render is that of the server: ORDEM_PADRAO, without touching the storage", () => {

    window.localStorage.setItem(KEY, "status");
    const getValue = vi.spyOn(Storage.prototype, "getItem");

    const html = renderToStaticMarkup(<TabelaDeCampanhas linhas={ROWS} moeda="BRL" />);

    expect(html).toContain('<option value="mais_recentes" selected=""');
    expect(html).not.toContain('<option value="status" selected=""');


    expect(getValue).not.toHaveBeenCalled();
  });

  it("the read contract falls into default in unknown value, corrupted and storage that throws", () => {
    const storage = window.localStorage;
    for (const lixo of ["mais_urgentes", "MAIS_RECENTES", "status ", "", "{", "null"]) {
      storage.setItem(KEY, lixo);
      expect(readRememberedSort(storage), `valor salvo: ${JSON.stringify(lixo)}`).toBe(
        DEFAULT_ORDER,
      );
    }


    storage.setItem(KEY, "status");
    expect(readRememberedSort(storage)).toBe("status");


    const blocked: Pick<Storage, "getItem" | "setItem"> = {
      getItem() {
        throw new Error("SecurityError");
      },
      setItem() {},
    };
    expect(readRememberedSort(blocked)).toBe(DEFAULT_ORDER);
    expect(readRememberedSort(null)).toBe(DEFAULT_ORDER);
  });
});
