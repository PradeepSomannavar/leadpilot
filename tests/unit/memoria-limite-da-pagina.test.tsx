import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "11111111-1111-4111-8111-111111111111";

const database = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  conteudo: "",
  role: "admin" as string,
  isPlatformAdmin: false,
  support: null as null | { status: string; access_mode: string; organization_id: string },

  podePublicar: true,
}));
const { definir: setValue } = vi.hoisted(() => ({ definir: vi.fn() }));

vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn(() => new Promise(() => {})), post: vi.fn(), patch: vi.fn() },
}));
vi.mock("@/app/actions/settings/definirLimiteDoPesoDaMemoria", () => ({
  definirLimiteDoPesoDaMemoria: setValue,
}));
vi.mock("@/hooks/auth/AuthProvider", async (orig) => ({
  ...((await orig()) as Record<string, unknown>),
  usePermission: () => database.podePublicar,
}));
vi.mock("@/lib/auth/server", () => ({
  requireAuth: vi.fn(async () => ({
    id: "actor",
    idioma: "pt-BR",
    is_platform_admin: database.isPlatformAdmin,
    support: database.support,
  })),
  resolveActiveOrg: vi.fn(async () => ({ orgId: ORG, role: database.role, timezone: "America/Sao_Paulo" })),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      const chain: Record<string, unknown> = {
        then: (ok: (v: unknown) => unknown, error: (e: unknown) => unknown) =>
          Promise.resolve({ data: [], error: null }).then(ok, error),
        maybeSingle: async () => ({
          data:
            table === "organizations"
              ? { settings: database.settings }
              : table === "org_memory_pointers"
                ? { version_id: "v1" }
                : table === "org_memory_versions"
                  ? { id: "v1", version_number: 1, content: database.conteudo, created_at: "2026-10-01T00:00:00Z" }
                  : null,
          error: null,
        }),
      };
      for (const m of ["select", "eq", "neq", "order"]) chain[m] = () => chain;
      return chain;
    },
  }),
}));

import OrgMemoryPage from "@/app/app/ai/memory/page";
import { pesoDaMemoriaEmTokens } from "@/app/app/ai/memory/_client";


const MEDIUM = "c".repeat(3_500);

async function open() {
  const page = await OrgMemoryPage();
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={qc}>{page}</QueryClientProvider>);
}

beforeEach(() => {
  vi.clearAllMocks();
  database.settings = {};
  database.conteudo = MEDIUM;
  database.role = "admin";
  database.isPlatformAdmin = false;
  database.support = null;
  database.podePublicar = true;
});
afterEach(cleanup);

describe("the page delivers the company's saved limit to the screen", () => {
  it("premise: the average text is between 800 and the recommended", () => {
    const weight = pesoDaMemoriaEmTokens(MEDIUM, [], "2026-10-31");
    expect(weight).toBeGreaterThan(800);
    expect(weight).toBeLessThan(1_500);
  });

  it("no choice saved, the recommended value is valid and the middle text does not light the warning", async () => {
    await open();
    expect((screen.getByRole("spinbutton") as HTMLInputElement).value).toBe("1500");
    expect(screen.queryByTestId("memoria-peso-aviso")).toBeNull();
  });

  it("with 800 saved, the field shows 800 and the same text lights up the warning", async () => {
    database.settings = { memoria_da_ia: { limite_do_aviso_tokens: 800 } };
    await open();
    expect((screen.getByRole("spinbutton") as HTMLInputElement).value).toBe("800");
    expect(screen.getByTestId("memoria-peso-aviso")).not.toBeNull();
  });

  it("saving a new limit takes effect on the same screen, without reloading", async () => {
    database.settings = { memoria_da_ia: { limite_do_aviso_tokens: 800 } };
    setValue.mockResolvedValue({ ok: true, valor: 5_000, mudou: true });
    await open();
    expect(screen.getByTestId("memoria-peso-aviso")).not.toBeNull();
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "5000" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByTestId("memoria-peso-aviso")).toBeNull());
    expect(setValue).toHaveBeenCalledWith(5_000);
  });
});

describe("whoever edits the limit is who the action accepts", () => {
  it("company admin receives the field", async () => {
    await open();
    expect(screen.getByRole("spinbutton")).not.toBeNull();
  });

  it("manager sees limit in effect, no field", async () => {
    database.role = "manager";
    database.podePublicar = false;
    database.settings = { memoria_da_ia: { limite_do_aviso_tokens: 3_000 } };
    await open();
    expect(screen.queryByRole("spinbutton")).toBeNull();
    expect(screen.getByTestId("memoria-limite").textContent).toContain("3,000");
  });

  it("platform admin with manager role does not receive the field that the action would refuse", async () => {
    database.role = "manager";
    database.isPlatformAdmin = true;
    database.podePublicar = true;
    await open();
    expect(screen.queryByRole("spinbutton")).toBeNull();
  });

  it("admin in read-only tracking does not receive the field", async () => {
    database.support = { status: "active", access_mode: "read_only", organization_id: ORG };
    await open();
    expect(screen.queryByRole("spinbutton")).toBeNull();
  });
});
