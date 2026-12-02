import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

const cases: { status: string }[] = [];
vi.mock("@/hooks/ai/useCases", () => ({ useCases: () => ({ data: { cases: cases, open_count: cases.length } }) }));

import { ContadorDeCasos } from "@/components/shell/ContadorDeCasos";
import { sidebarGroups } from "@/lib/navigation/registry";

describe("case counter in the menu", () => {
  it("only count those waiting for someone", () => {
    cases.splice(0, cases.length, { status: "awaiting_human" }, { status: "awaiting_lead" }, { status: "awaiting_human" });
    render(<ContadorDeCasos compacto={false} />);
    expect(screen.getByTestId("contador-de-casos").textContent).toBe("2");
  });

  it("no pending, don't draw anything — number zero trains you to ignore the number", () => {
    cases.splice(0, cases.length, { status: "awaiting_lead" });
    const { container } = render(<ContadorDeCasos compacto={false} />);
    expect(container.innerHTML).toBe("");
  });

  it("Cases is in the AI menu with the declared counter", () => {
    const ia = sidebarGroups(true, null).find((g) => g.group.id === "ia");
    expect(ia?.items.find((i) => i.href === "/app/ai/cases")?.contador).toBe("casos");
  });
});
