import { readFileSync } from "node:fs";
import { join } from "node:path";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "00000000-0000-4000-8000-0000000000aa";
const QUEUE = "11111111-1111-4111-8111-111111111111";

const h = vi.hoisted(() => ({
  modulos: ["setores"] as string[],
  filas: [
    { id: "11111111-1111-4111-8111-111111111111", name: "Comercial", color: "#2277ff", description: null, created_at: "", updated_at: "", member_count: 1, schedule: {} },
    { id: "22222222-2222-4222-8222-222222222222", name: "Suporte", color: null, description: null, created_at: "", updated_at: "", member_count: 2, schedule: {} },
  ],
}));

vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: vi.fn(async (url: string) => {
      if (url.startsWith("/api/v1/attendants/sectors")) return { data: h.filas };
      if (url.startsWith("/api/v1/conversations/counts"))
        return { data: { unassigned: 0, mine: 0, all: 0, por_fila: { [QUEUE]: 3 } } };
      return { data: [] };
    }),
  },
}));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({
    user: { id: "u1", support: null },
    activeOrg: {
      orgId: "00000000-0000-4000-8000-0000000000aa",
      role: "agent",
      visibility_mode: "all",
      modulos_ligados: h.modulos,
    },
  }),
  usePermission: () => true,
}));

import { InboxFilters, OpcaoDaFila, type InboxFiltersValue } from "@/components/inbox/InboxFilters";
import { filtrosAuxiliaresDaContagem } from "@/app/api/v1/conversations/counts/route";
import { listConversationsQuerySchema } from "@/lib/schemas";

const root = process.cwd();
const source = (rel: string) => readFileSync(join(root, rel), "utf8");

beforeEach(() => {
  h.modulos = ["setores"];
});

afterEach(() => cleanup());

describe("#3876 — queue traverses schema, route and handler", () => {
  it("the schema accepts sector_id (uuid) and rejects what is not uuid", () => {
    expect(listConversationsQuerySchema.safeParse({ sector_id: QUEUE }).success).toBe(true);
    expect(listConversationsQuerySchema.safeParse({ sector_id: "comercial" }).success).toBe(false);

    expect(listConversationsQuerySchema.safeParse({}).success).toBe(true);
  });

  it("the route READS sector_id from the URL (the link that typecheck does not pick up)", () => {
    const route = source("app/api/v1/conversations/route.ts");
    expect(route).toMatch(/sector_id:\s*url\.searchParams\.get\("sector_id"\)/);
  });

  it("the handler filters by the column, at WHERE — before `limit`", () => {
    const handler = source("app/api/v1/conversations/_handler.ts");
    expect(handler).toMatch(/if \(q\.sector_id\) query = query\.eq\("sector_id", q\.sector_id\);/);


    expect(handler).toMatch(/snooze_until, sector_id, created_at, updated_at/);
  });

  it("the hook serializes sector_id in the GET of the list", () => {
    const hook = source("hooks/inbox/useConversationsRealtime.ts");
    expect(hook).toMatch(/if \(filters\.sector_id\) qs\.set\("sector_id", filters\.sector_id\);/);
  });
});

describe("#3876 — the count per queue", () => {
  it("tab count applies to chosen queue (badge doesn't count what the list hides)", () => {
    const filters = filtrosAuxiliaresDaContagem(new URLSearchParams({ sector_id: QUEUE }));
    expect(filters).toContainEqual(["sector_id", QUEUE]);
  });

  it("id that is not uuid does not enter: count ignores instead of diverging", () => {
    const filters = filtrosAuxiliaresDaContagem(new URLSearchParams({ sector_id: "comercial" }));
    expect(filters.some(([column]) => column === "sector_id")).toBe(false);
  });

  it("the route returns `por_fila` per sector, with the Queue predicate", () => {
    const route = source("app/api/v1/conversations/counts/route.ts");
    expect(route).toMatch(/por_fila: Object\.fromEntries\(contagensPorFila\)/);
    expect(route).toMatch(/countExact\(\[\.\.\.semOFiltroDaTela, \["sector_id", idDaFila\] as const\]\)/);
    expect(route).toMatch(/comandosDaFila\(automaticoDaOrg\)/);


    expect(route).toMatch(/auxiliares\.filter\(\(\[coluna\]\) => coluna !== "sector_id"\)/);
  });
});

describe("#3876 — the selector shows the queue with its color", () => {
  it("the option draws color, name and how many wait", () => {
    render(<OpcaoDaFila fila={h.filas[0]!} esperando={3} />);
    const point = document.querySelector('[data-cor-da-fila="11111111-1111-4111-8111-111111111111"]') as HTMLElement;
    expect(point.style.backgroundColor).toBe("rgb(34, 119, 255)");
    expect(screen.getByText("Comercial")).toBeTruthy();
    expect(screen.getByText("3")).toBeTruthy();
  });

  it("row without color does not draw a point, and empty row does not draw zero", () => {
    render(<OpcaoDaFila fila={h.filas[1]!} esperando={0} />);
    expect(document.querySelector("[data-cor-da-fila]")).toBeNull();
    expect(screen.queryByText("0")).toBeNull();
  });

  it("the selector exists when the organization has queues", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <InboxFilters
          value={{ tab: "all", search: "", onlyUnread: false }}
          onChange={vi.fn()}
          filas={h.filas}
        />
      </QueryClientProvider>,
    );
    const trigger = await screen.findByTestId("filtro-de-fila");
    expect(trigger.getAttribute("aria-label")).toBe("Filter by queue");
    expect(trigger.textContent).toContain("All queues");
  });

  it("organization without queues DOES NOT draw the selector (Sectors module off or without queue)", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <InboxFilters value={{ tab: "all", search: "", onlyUnread: false }} onChange={vi.fn()} />
      </QueryClientProvider>,
    );

    await screen.findByLabelText("Search conversations");
    expect(screen.queryByTestId("filtro-de-fila")).toBeNull();
  });

  it("the chosen value becomes `sector_id` in the filter state", () => {
    const value: InboxFiltersValue = {
      tab: "all",
      search: "",
      onlyUnread: false,
      sector_id: QUEUE,
    };
    expect(value.sector_id).toBe(QUEUE);

    const layout = source("components/inbox/InboxLayout.tsx");
    expect(layout).toMatch(/sector_id: filterValue\.sector_id,/);
  });
});
