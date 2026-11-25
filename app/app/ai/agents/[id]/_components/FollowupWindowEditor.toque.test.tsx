import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { FollowupWindowEditor } from "./FollowupWindowEditor";

const WINDOW = { start: "09:00", end: "18:00", weekdays: [1, 2, 3, 4, 5] };

function renderEditor(onChange = vi.fn()) {
  render(<FollowupWindowEditor value={WINDOW} onChange={onChange} />);
  return onChange;
}

/** Os sete chips de dia, na ordem em que aparecem. */
function days(): HTMLElement[] {
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((label) =>
    screen.getByRole("button", { name: label }),
  );
}

describe("#3923 — alvo de toque dos dias", () => {
  it("⭐ cada dia tem 44px de piso no celular e volta ao chip compacto no desktop", () => {
    renderEditor();

    for (const day of days()) {
      const classes = day.className.split(/\s+/);
      expect(classes, day.textContent ?? "").toContain("min-h-11");
      expect(classes, day.textContent ?? "").toContain("lg:min-h-0");
    }
  });

  it("o dia ativo continua marcado por escrito para quem lê a tela", () => {
    renderEditor();

// `aria-pressed` is what the screen reader announces; styling alone does not count.
    expect(screen.getByRole("button", { name: "Mon" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Sun" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("CONTROLE: o toque no dia continua alternando — o alvo novo não mudou o comportamento", async () => {
    const onChange = renderEditor();

    await userEvent.click(screen.getByRole("button", { name: "Sun" }));

    expect(onChange).toHaveBeenCalledWith({ ...WINDOW, weekdays: [0, 1, 2, 3, 4, 5] });
  });
});
