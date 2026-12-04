import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  arquivar: vi.fn(),
  toast: vi.fn(),
  criar: vi.fn(),
  validade: vi.fn(),
}));

const LEARNINGS = [
  {
    id: "a1",
    title: "Não prometer frete grátis",
    body: "Frete grátis só com aprovação do humano.",
    source: "manual" as const,
    status: "active" as const,
    created_at: "2026-11-01T10:00:00Z",
    valid_until: null,
  },
  {
    id: "a2",
    title: "Cardápio muda às sextas",
    body: "Às sextas o cardápio é o executivo.",
    source: "flywheel" as const,
    status: "active" as const,
    created_at: "2026-11-02T10:00:00Z",
    valid_until: null,
  },
  {
    id: "a3",
    title: "Nunca citar concorrente",
    body: "Não citar concorrente pelo nome.",
    source: "agent" as const,
    status: "active" as const,
    created_at: "2026-11-03T10:00:00Z",
    valid_until: null,
  },
];

vi.mock("@/hooks/ai/useOrgMemory", () => ({
  useOrgMemory: () => ({ data: { document: null, versions: [], entries: LEARNINGS } }),
  usePublishOrgMemory: () => ({ mutate: vi.fn(), isPending: false }),
  useCreateOrgMemoryEntry: () => ({ mutate: h.criar, isPending: false }),
  useSetOrgMemoryEntryStatus: () => ({
    isPending: false,
    mutate: (input: unknown, opts?: { onSuccess?: () => void }) => {
      h.arquivar(input);
      opts?.onSuccess?.();
    },
  }),
  useSetOrgMemoryEntryValidity: () => ({ mutate: h.validade, isPending: false }),
  useOrgMemoryVersion: () => ({ isLoading: false, data: null }),
}));
vi.mock("@/hooks/auth/AuthProvider", () => ({ usePermission: () => true }));
vi.mock("@/app/actions/settings/definirLimiteDoPesoDaMemoria", () => ({
  definirLimiteDoPesoDaMemoria: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: h.toast, error: vi.fn(), info: vi.fn() } }));

import { OrgMemoryClient } from "@/app/app/ai/memory/_client";

function build() {
  render(
    <OrgMemoryClient
      initialState={{ document: null, versions: [], entries: LEARNINGS }}
      hoje="2026-11-06"
      limiteDoAviso={4000}
      podeEditarOLimite={false}
    />,
  );
}


function header(titulo: RegExp) {
  return screen.getByRole("button", { name: titulo });
}

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("Learnings collected", () => {
  it("with 3 learnings, the three start closed and no body appears", () => {
    build();
    const headers = [
      header(/Não prometer frete grátis/),
      header(/Cardápio muda às sextas/),
      header(/Nunca citar concorrente/),
    ];
    for (const c of headers) expect(c.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Frete grátis só com aprovação do humano.")).toBeNull();
    expect(screen.queryByText("Às sextas o cardápio é o executivo.")).toBeNull();
    expect(screen.queryByText("Não citar concorrente pelo nome.")).toBeNull();
  });

  it("opening the second closes the first — one open at a time", async () => {
    const user = userEvent.setup();
    build();
    await user.click(header(/Não prometer frete grátis/));
    expect(header(/Não prometer frete grátis/).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Frete grátis só com aprovação do humano.")).toBeTruthy();

    await user.click(header(/Cardápio muda às sextas/));
    expect(header(/Cardápio muda às sextas/).getAttribute("aria-expanded")).toBe("true");
    expect(header(/Não prometer frete grátis/).getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Frete grátis só com aprovação do humano.")).toBeNull();
    expect(screen.getByText("Às sextas o cardápio é o executivo.")).toBeTruthy();
  });

  it("clicking on it again closes it (toggle), and the panel leaves the DOM", async () => {
    const user = userEvent.setup();
    build();
    const second = header(/Cardápio muda às sextas/);
    await user.click(second);
    const panel = screen.getByText("Às sextas o cardápio é o executivo.").closest("[role='region']");
    expect(panel).not.toBeNull();

    expect(second.getAttribute("aria-controls")).toBe(panel?.getAttribute("id"));

    await user.click(header(/Cardápio muda às sextas/));
    expect(header(/Cardápio muda às sextas/).getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Às sextas o cardápio é o executivo.")).toBeNull();
  });

  it("with the line open, file continues calling the route and warning", async () => {
    const user = userEvent.setup();
    build();
    await user.click(header(/Cardápio muda às sextas/));
    await user.click(screen.getByRole("button", { name: /Archive/ }));
    expect(h.arquivar).toHaveBeenCalledWith({ id: "a2", status: "archived" });
    expect(h.toast).toHaveBeenCalledWith("Learning archived.");
  });

  it("opening the new learning form does not open any lines", async () => {
    const user = userEvent.setup();
    build();
    await user.click(screen.getByRole("button", { name: /New learning/ }));
    expect(screen.getByLabelText("Title")).toBeTruthy();
    for (const titulo of [
      /Não prometer frete grátis/,
      /Cardápio muda às sextas/,
      /Nunca citar concorrente/,
    ]) {
      expect(header(titulo).getAttribute("aria-expanded")).toBe("false");
    }
  });
});
