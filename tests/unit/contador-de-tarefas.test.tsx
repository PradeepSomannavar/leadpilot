import { render, screen } from "@testing-library/react";
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { ROLE_RANK, type AuthUser, type Role } from "@/lib/auth/types";
import { createClient } from "@/lib/supabase/server";
import type { Tarefa } from "@/lib/tarefas/tipos";

const ORG = "22222222-2222-4222-8222-222222222222";
const OTHER_ORG = "33333333-3333-4333-8333-333333333333";
const ANA = "11111111-1111-4111-8111-111111111111";


let order: { filtros?: unknown; opcoes?: unknown } = {};
let tasks: Array<Pick<Tarefa, "id" | "status">> = [];

vi.mock("@/hooks/tasks/useTasks", () => ({
  useTasks: (filters: unknown, options: unknown) => {
    order = { filtros: filters, opcoes: options };
    return { tarefas: tasks };
  },
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

import { ContadorDeTarefas } from "@/components/shell/ContadorDeTarefas";
import { sidebarGroups } from "@/lib/navigation/registry";

function withStatus(...statuses: Array<Tarefa["status"]>): Array<Pick<Tarefa, "id" | "status">> {
  return statuses.map((status, i) => ({ id: `t${i}`, status }));
}

describe("task counter in the menu", () => {
  it("open account of the logged in user: pending + in_progress", () => {
    tasks = withStatus("pending", "in_progress", "done", "cancelled");
    render(<ContadorDeTarefas compacto={false} />);

    expect(screen.getByTestId("contador-de-tarefas").textContent).toBe("2");

    expect(screen.getByTestId("contador-de-tarefas").getAttribute("aria-label")).toBe(
      "2 open tasks",
    );
  });

  it("asks the route for MY open questions — never those of the team", () => {
    tasks = withStatus("pending");
    render(<ContadorDeTarefas compacto={false} />);


    expect(order.filtros).toEqual({ aberto: true, assigned_to: "me" });
  });

  it("recharges every 60 sec, like the Case counter", () => {
    tasks = withStatus("pending");
    render(<ContadorDeTarefas compacto={false} />);
    expect(order.opcoes).toEqual({ refetchInterval: 60_000 });
  });

  it("without an open task, don't draw anything — number zero trains you to ignore the number", () => {
    tasks = withStatus("done", "cancelled");
    const { container } = render(<ContadorDeTarefas compacto={false} />);
    expect(container.innerHTML).toBe("");
  });

  it("on the first load (list still empty) it doesn't draw anything either", () => {
    tasks = [];
    const { container } = render(<ContadorDeTarefas compacto={false} />);
    expect(container.innerHTML).toBe("");
  });

  it("an open task speaks in the singular", () => {
    tasks = withStatus("pending");
    render(<ContadorDeTarefas compacto={false} />);
    expect(screen.getByTestId("contador-de-tarefas").getAttribute("aria-label")).toBe(
      "1 open task",
    );
  });

  it("in the collapsed bar it becomes POINT: without number, but with the count on the label", () => {
    tasks = withStatus("pending", "in_progress", "pending");
    render(<ContadorDeTarefas compacto />);
    const counter = screen.getByTestId("contador-de-tarefas");
    expect(counter.textContent).toBe("");
    expect(counter.getAttribute("aria-label")).toBe("3 open tasks");
    expect(counter.className).toContain("h-2");
    expect(counter.className).toContain("w-2");
  });

  it("Tasks is in the menu with the declared counter", () => {
    const crm = sidebarGroups(true, null).find((g) => g.group.id === "crm");
    expect(crm?.items.find((i) => i.href === "/app/tasks")?.contador).toBe("tarefas");
  });
});



function session(role: Role = "agent") {
  const user: AuthUser = {
    id: ANA,
    email: "ana@example.com",
    full_name: "Ana",
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en" as const,
    organizations: [{ organization_id: ORG, organization_name: "Org", role: role }],
  };
  vi.mocked(requireRole).mockImplementation(async (min: Role) =>
    ROLE_RANK[role] >= ROLE_RANK[min]
      ? { ok: true, user, org: { orgId: ORG, name: "Org", role: role } }
      : { ok: false, response: fail("forbidden_role", `Requer role >= ${min}.`, 403, {}) },
  );
}


function doSupabase() {
  const filters: Array<[string, string, unknown]> = [];
  const elo: Record<string, unknown> = {};
  for (const metodo of ["select", "order", "limit", "gte", "lte"]) elo[metodo] = () => elo;
  elo.eq = (column: string, value: unknown) => (filters.push(["eq", column, value]), elo);
  elo.is = (column: string, value: unknown) => (filters.push(["is", column, value]), elo);
  elo.in = (column: string, values: unknown) => (filters.push(["in", column, values]), elo);
  elo.then = (response: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(response);
  vi.mocked(createClient).mockResolvedValue({ from: () => elo } as never);
  return filters;
}

describe("GET /api/v1/tasks — the query that the counter makes", () => {
  it("`aberto=true` with `assigned_to=me` becomes pending+in_progress DO session user", async () => {
    session();
    const filters = doSupabase();
    const { GET } = await import("@/app/api/v1/tasks/route");

    const response = await GET(new NextRequest("http://x/api/v1/tasks?aberto=true&assigned_to=me"));

    expect(response.status).toBe(200);
    expect(filters).toContainEqual(["in", "status", ["pending", "in_progress"]]);
    expect(filters).toContainEqual(["eq", "assigned_to", ANA]);

    expect(filters).toContainEqual(["eq", "organization_id", ORG]);
    expect(filters.flat()).not.toContain(OTHER_ORG);
  });

  it("`done` and `cancelled` are left out of the count by construction", async () => {
    session();
    const filters = doSupabase();
    const { GET } = await import("@/app/api/v1/tasks/route");

    await GET(new NextRequest("http://x/api/v1/tasks?aberto=true&assigned_to=me"));

    const status = filters
      .filter(([, column]) => column === "status")
      .flatMap(([, , v]) => v as string[]);
    expect(status).not.toContain("done");
    expect(status).not.toContain("cancelled");
  });
});
