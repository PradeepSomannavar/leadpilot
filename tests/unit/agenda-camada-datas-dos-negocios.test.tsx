import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CamadaDatasDosNegocios } from "@/app/app/agenda/_components/CamadaDatasDosNegocios";
import type { PipelineWithDates } from "@/lib/agenda/datas-dos-negocios";

// Polyfills that Radix Select requires and jsdom lacks (same pattern as
// tests/unit/calendario-do-funil-por-campo-de-data.test.tsx).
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
];

const WINDOW = { de: "2026-03-09", ate: "2026-03-15" };


function answerWith(
  items: Array<{
    id: string;
    titulo: string;
    dia: string;
    rotulos: string[];
    funilId?: string;
    funilNome?: string;
    etapaNome?: string | null;
  }>,
  extra: Record<string, unknown> = {},
) {
  return {
    ok: true,
    json: async () => ({
      data: {
        itens: items.map((i) => ({
          negocio: {
            id: i.id,
            titulo: i.titulo,
            funilId: i.funilId ?? "p-viagens",
            funilNome: i.funilNome ?? "Viagens",
            etapaNome: i.etapaNome ?? "Reservado",
          },
          dia: i.dia,
          rotulos: i.rotulos,
        })),
        truncado: false,
        ...extra,
      },
    }),
  } as unknown as Response;
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => answerWith([])));
});

describe("'Business Dates' Layer in Calendar", () => {
  it("without a funnel with a date field, it doesn’t draw ANYTHING — the Agenda remains the same as before", () => {
    const { container } = render(<CamadaDatasDosNegocios funis={[]} janela={WINDOW} />);
    expect(container.innerHTML).toBe("");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("born OFF: switch off, no items and no search", () => {
    const { container } = render(<CamadaDatasDosNegocios funis={PIPELINES} janela={WINDOW} />);

    const toggle = screen.getByTestId("camada-datas-alternar");
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByTestId("camada-datas-itens")).toBeNull();
    expect(screen.queryByTestId("camada-datas-campo")).toBeNull();

    expect(container.querySelectorAll('[data-testid^="camada-datas-dia-"]')).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("on without field chosen: asks for choice instead of guessing the field", async () => {
    render(<CamadaDatasDosNegocios funis={PIPELINES} janela={WINDOW} />);

    await userEvent.click(screen.getByTestId("camada-datas-alternar"));

    expect(screen.getByTestId("camada-datas-alternar").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("camada-datas-aviso").textContent).toContain("Choose the date field");

    expect(fetch).not.toHaveBeenCalled();
  });

  it("with chosen field: search in the right window and enter the deal for the day, with the field label", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        answerWith([
          { id: "lead-1", titulo: "Família Prado — Gramado", dia: "2026-03-10", rotulos: ["Embarque"] },
        ]),
      ),
    );

    render(<CamadaDatasDosNegocios funis={PIPELINES} janela={WINDOW} />);
    await userEvent.click(screen.getByTestId("camada-datas-alternar"));
    await userEvent.click(screen.getByRole("combobox", { name: "Deal date field" }));
    await userEvent.click(await screen.findByRole("option", { name: "Embarque" }));

    const day = await screen.findByTestId("camada-datas-dia-2026-03-10");
    expect(day.textContent).toContain("Família Prado — Gramado");

    expect(day.textContent).toContain("Embarque");
    expect(day.textContent).not.toContain("data do negócio");



    const url = String((fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0]![0]);
    expect(url).toContain("pipeline_id=p-viagens");
    expect(url).toContain("campo=data_inicio");
    expect(url).toContain("de=2026-03-09");
    expect(url).toContain("ate=2026-03-15");
  });

  it("the item is READ ONLY: a link to the deal in the funnel, and no writing gesture", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        answerWith([
          { id: "lead-1", titulo: "Família Prado — Gramado", dia: "2026-03-10", rotulos: ["Embarque"] },
        ]),
      ),
    );

    render(<CamadaDatasDosNegocios funis={PIPELINES} janela={WINDOW} />);
    await userEvent.click(screen.getByTestId("camada-datas-alternar"));
    await userEvent.click(screen.getByRole("combobox", { name: "Deal date field" }));
    await userEvent.click(await screen.findByRole("option", { name: "Embarque" }));

    const item = await screen.findByTestId("camada-datas-item-lead-1");
    expect(item.tagName).toBe("A");
    expect(item.getAttribute("href")).toBe("/app/pipelines/p-viagens?lead=lead-1");
    expect(item.className).toMatch(/(^|\s)min-h-11(\s|$)/);
    expect(item.className).toMatch(/(^|\s)lg:min-h-0(\s|$)/);



    const buttons = screen
      .getByTestId("camada-datas-itens")
      .querySelectorAll("button, input, textarea, form");
    expect(buttons).toHaveLength(0);
  });

  it("field renamed/deleted: the choice is forgotten and the reason is visible", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        json: async () => ({ error: { code: "campo_nao_e_data", message: "sumiu" } }),
      }) as unknown as Response),
    );

    render(<CamadaDatasDosNegocios funis={PIPELINES} janela={WINDOW} />);
    await userEvent.click(screen.getByTestId("camada-datas-alternar"));
    await userEvent.click(screen.getByRole("combobox", { name: "Deal date field" }));
    await userEvent.click(await screen.findByRole("option", { name: "Embarque" }));



    expect((await screen.findByTestId("camada-datas-erro")).textContent).toContain(
      "This date field no longer exists in this pipeline.",
    );
    expect(screen.getByTestId("camada-datas-aviso").textContent).toContain("Choose the date field");
  });

  it("Changing the funnel erases the warning about the field that disappeared in the previous funnel", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        json: async () => ({ error: { code: "campo_nao_e_data", message: "sumiu" } }),
      }) as unknown as Response),
    );
    const other: PipelineWithDates = { id: "p-outro", nome: "Other", campos: [{ key: "prazo", label: "Deadline" }] };

    render(<CamadaDatasDosNegocios funis={[...PIPELINES, other]} janela={WINDOW} />);
    await userEvent.click(screen.getByTestId("camada-datas-alternar"));
    await userEvent.click(screen.getByRole("combobox", { name: "Deal date field" }));
    await userEvent.click(await screen.findByRole("option", { name: "Embarque" }));
    await screen.findByTestId("camada-datas-erro");

    await userEvent.click(screen.getByRole("combobox", { name: "Dates pipeline" }));
    await userEvent.click(await screen.findByRole("option", { name: "Other" }));

    expect(screen.queryByTestId("camada-datas-erro")).toBeNull();
    expect(screen.getByTestId("camada-datas-aviso").textContent).toContain("Choose the date field");
  });

  it("date of the period that does not exist in the calendar: same exit — choice forgotten, reason in sight", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        json: async () => ({ error: { code: "data_de_calendario_invalida", message: "data" } }),
      }) as unknown as Response),
    );

    render(<CamadaDatasDosNegocios funis={PIPELINES} janela={WINDOW} />);
    await userEvent.click(screen.getByTestId("camada-datas-alternar"));
    await userEvent.click(screen.getByRole("combobox", { name: "Deal date field" }));
    await userEvent.click(await screen.findByRole("option", { name: "Embarque" }));

    expect((await screen.findByTestId("camada-datas-erro")).textContent).toContain(
      "The period date doesn't exist on the calendar.",
    );
    expect(screen.getByTestId("camada-datas-aviso").textContent).toContain("Choose the date field");
  });

  it("empty list is an answer, not an error: it says that no one has a date in the period", async () => {
    render(<CamadaDatasDosNegocios funis={PIPELINES} janela={WINDOW} />);
    await userEvent.click(screen.getByTestId("camada-datas-alternar"));
    await userEvent.click(screen.getByRole("combobox", { name: "Deal date field" }));
    await userEvent.click(await screen.findByRole("option", { name: "Embarque" }));

    expect((await screen.findByTestId("camada-datas-vazio")).textContent).toContain(
      "No deals with that date field in this period",
    );
  });
});
