import { render, screen } from "@testing-library/react";
import { createElement } from "react";
import { describe, expect, it } from "vitest";

import { CalendarGrid } from "@/components/calendar/CalendarGrade";
import { IdiomaProvider, useT } from "@/lib/i18n/LanguageProvider";

function gridWithFailureOfLoad(locale: "pt-BR" | "es") {
  return render(
    createElement(IdiomaProvider, {
      locale,
      children: createElement(CalendarGrid, {
        visao: "dia",
        ancora: new Date(2026, 8, 14, 12),
        agora: new Date(2026, 8, 14, 8),
        fuso: Intl.DateTimeFormat().resolvedOptions().timeZone,
        pessoas: [],
        agendamentos: [],
        interacao: { horariosPorDia: {}, motivo: "erro", duracaoMin: 30, onMarcarEm: () => {} },
      }),
    }),
  );
}

describe("the agenda block speaks the language of the reader", () => {
  it("in Spanish, the date, time and reason are translated", () => {
    gridWithFailureOfLoad("es");
    const block = screen.getByTestId("bloco-2026-09-14-09:00");
    expect(block).toBeDisabled();
    expect(block.getAttribute("aria-label")).toBe(
      "September 14 at 09:00 — I couldn't load the time slots",
    );
    expect(block.getAttribute("title")).toBe("I couldn't load the time slots");
  });

  it("in Portuguese, the sentence is the same as before going through t()", () => {
    gridWithFailureOfLoad("pt-BR");
    const block = screen.getByTestId("bloco-2026-09-14-09:00");
    expect(block.getAttribute("aria-label")).toBe(
      "September 14 at 09:00 — I couldn't load the time slots",
    );
    expect(block.getAttribute("title")).toBe("I couldn't load the time slots");
  });
});

describe("the lang attribute of the document follows the language", () => {
  it("exchanges together with the provider, and the text changes together", () => {
    function ButtonSave() {
      const t = useT();
      return createElement("button", null, t("Save"));
    }
    const page = (locale: "pt-BR" | "es" | "en") =>
      createElement(IdiomaProvider, { locale, children: createElement(ButtonSave) });

    const { rerender } = render(page("es"));
    expect(screen.getByRole("button")).toHaveTextContent("Save");


    expect(document.documentElement.lang).toBe("en");

    rerender(page("pt-BR"));
    expect(screen.getByRole("button")).toHaveTextContent("Save");
    expect(document.documentElement.lang).toBe("en");

    rerender(page("en"));
    expect(screen.getByRole("button")).toHaveTextContent("Save");
    expect(document.documentElement.lang).toBe("en");
  });
});
