import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

const count: { fila?: number; unassigned: number } = { unassigned: 0 };
vi.mock("@/hooks/auth/AuthProvider", () => ({ useAuth: () => ({ activeOrg: { orgId: "org-1" } }) }));
vi.mock("@/hooks/inbox/useConversationCounts", () => ({
  useConversationCounts: () => ({ data: { ...count, mine: 0, all: 0 } }),
}));

import { ContadorDaFila } from "@/components/shell/ContadorDaFila";
import { sidebarGroups } from "@/lib/navigation/registry";

describe("queue counter in the menu", () => {
  it("shows how many conversations a person expects", () => {
    count.fila = 2;
    render(<ContadorDaFila compacto={false} />);
    expect(screen.getByTestId("contador-da-fila").textContent).toBe("2");
  });

  it("reads the old name when the route does not yet send `fila`", () => {
    delete count.fila;
    count.unassigned = 3;
    render(<ContadorDaFila compacto={false} />);
    expect(screen.getAllByTestId("contador-da-fila").at(-1)?.textContent).toBe("3");
  });

  it("without anyone waiting, don't draw anything — number zero trains you to ignore the number", () => {
    count.fila = 0;
    count.unassigned = 0;
    const { container } = render(<ContadorDaFila compacto={false} />);
    expect(container.innerHTML).toBe("");
  });

  it("Inbox is in the menu with the queue counter declared", () => {
    const service = sidebarGroups(true, null).find((g) => g.group.id === "atendimento");
    expect(service?.items.find((i) => i.href === "/app/inbox")?.contador).toBe("fila");
  });
});
