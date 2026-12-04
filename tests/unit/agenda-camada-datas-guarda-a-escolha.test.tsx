import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CamadaDatasDosNegocios } from "@/app/app/agenda/_components/CamadaDatasDosNegocios";
import type { PipelineWithDates } from "@/lib/agenda/datas-dos-negocios";

// Polyfills that Radix Select requires and jsdom lacks (same pattern as
// tests/unit/agenda-camada-datas-dos-negocios.test.tsx).
window.HTMLElement.prototype.scrollIntoView = vi.fn();
window.HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
window.HTMLElement.prototype.setPointerCapture = vi.fn();
window.HTMLElement.prototype.releasePointerCapture = vi.fn();

const translate = Object.assign((text: string) => text, { t: (text: string) => text });
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => translate }));
vi.mock("@/hooks/i18n/useLocaleDeData", async () => ({
  useTagDeIdioma: () => "pt-BR",
  useLocaleDeData: async () => (await import("date-fns/locale")).ptBR,
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const PIPELINES: PipelineWithDates[] = [
  {
    id: "p-viagens",
    nome: "Viagens",
    campos: [
      { key: "data_inicio", label: "Embarque" },
      { key: "data_fim", label: "Follow-up" },
    ],
  },
  {
    id: "p-frota",
    nome: "Frota",
    campos: [{ key: "revisao", label: "Review" }],
  },
];


interface Choice {
  ligada: boolean;
  funilId: string | null;
  campo: string | null;
  campoFim: string | null;
}

const WINDOW = { de: "2026-03-09", ate: "2026-03-15" };

function answerEmpty() {
  return {
    ok: true,
    json: async () => ({ data: { itens: [], truncado: false } }),
  } as unknown as Response;
}

function build(choiceInitial: Choice | undefined, toChoose?: (choice: Choice) => void) {
  return render(
    <CamadaDatasDosNegocios
      funis={PIPELINES}
      janela={WINDOW}
      {...(choiceInitial ? { escolhaInicial: choiceInitial } : {})}
      {...(toChoose ? { aoEscolher: toChoose } : {})}
    />,
  );
}

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => answerEmpty()),
  );
});

describe("'Business dates' layer — the choice returns on the next visit", () => {
  it("open ON, in the recorded funnel and field, and search without any click", async () => {
    build({
      ligada: true,
      funilId: "p-viagens",
      campo: "data_inicio",
      campoFim: "data_fim",
    });


    expect(screen.getByTestId("camada-datas-alternar").getAttribute("aria-pressed")).toBe("true");

    expect(screen.getByTestId("camada-datas-itens")).toBeTruthy();

    expect(
      screen.getByRole("combobox", { name: "Deal date field" }).textContent,
    ).toContain("Embarque");
    expect(screen.getByRole("combobox", { name: "Second date field" }).textContent).toContain(
      "Follow-up",
    );
    expect(screen.queryByTestId("camada-datas-aviso")).toBeNull();


    const url = vi
      .mocked(fetch)
      .mock.calls.map(([target]) => String(target))
      .find((target) => target.includes("datas-dos-negocios"));
    expect(url).toContain("pipeline_id=p-viagens");
    expect(url).toContain("campo=data_inicio");
    expect(url).toContain("campo_fim=data_fim");
  });

  it("the choice saved OFF returns off — and without any search", () => {
    build({ ligada: false, funilId: "p-viagens", campo: "data_inicio", campoFim: null });

    expect(screen.getByTestId("camada-datas-alternar").getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByTestId("camada-datas-itens")).toBeNull();
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });

  it("each change is recorded ENTIRELY — call, choose field, choose second, change funnel", async () => {
    const gravadas: Choice[] = [];
    build(undefined, (choice) => gravadas.push(choice));

    await userEvent.click(screen.getByTestId("camada-datas-alternar"));


    expect(gravadas.at(-1)).toEqual({
      ligada: true,
      funilId: "p-viagens",
      campo: null,
      campoFim: null,
    });

    await userEvent.click(screen.getByRole("combobox", { name: "Deal date field" }));
    await userEvent.click(await screen.findByRole("option", { name: "Embarque" }));
    expect(gravadas.at(-1)).toEqual({
      ligada: true,
      funilId: "p-viagens",
      campo: "data_inicio",
      campoFim: null,
    });

    await userEvent.click(screen.getByRole("combobox", { name: "Second date field" }));
    await userEvent.click(await screen.findByRole("option", { name: "Follow-up" }));
    expect(gravadas.at(-1)).toEqual({
      ligada: true,
      funilId: "p-viagens",
      campo: "data_inicio",
      campoFim: "data_fim",
    });



    await userEvent.click(screen.getByRole("combobox", { name: "Dates pipeline" }));
    await userEvent.click(await screen.findByRole("option", { name: "Frota" }));
    expect(gravadas.at(-1)).toEqual({
      ligada: true,
      funilId: "p-frota",
      campo: null,
      campoFim: null,
    });
  });

  it("opening the Agenda DOES NOT overwrite what was saved", async () => {
    const gravadas: Choice[] = [];
    build(
      { ligada: true, funilId: "p-viagens", campo: "data_inicio", campoFim: null },
      (choice) => gravadas.push(choice),
    );



    await screen.findByTestId("camada-datas-aviso").catch(() => undefined);
    expect(gravadas).toEqual([]);
  });

  it("turning it off and on again returns to the SAME funnel and field as the person", async () => {
    const gravadas: Choice[] = [];
    build(
      { ligada: true, funilId: "p-viagens", campo: "data_inicio", campoFim: "data_fim" },
      (choice) => gravadas.push(choice),
    );

    await userEvent.click(screen.getByTestId("camada-datas-alternar"));
    expect(gravadas.at(-1)).toEqual({
      ligada: false,
      funilId: "p-viagens",
      campo: "data_inicio",
      campoFim: "data_fim",
    });

    cleanup();


    build(gravadas.at(-1)!);
    expect(screen.getByTestId("camada-datas-alternar").getAttribute("aria-pressed")).toBe("false");

    await userEvent.click(screen.getByTestId("camada-datas-alternar"));
    expect(
      screen.getByRole("combobox", { name: "Deal date field" }).textContent,
    ).toContain("Embarque");
  });
});
