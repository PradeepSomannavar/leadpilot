import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  papel: "agent" as string | undefined,
  modulos: ["setores"] as string[],
  filas: [
    { id: "fila-comercial", name: "Comercial", color: "#ff8800", description: null, created_at: "", updated_at: "", member_count: 2, schedule: {} },
    { id: "fila-suporte", name: "Suporte", color: null, description: null, created_at: "", updated_at: "", member_count: 3, schedule: {} },
  ],
}));

const put = vi.fn(async (urlLocal: string, bodyLocal: unknown) => ({
  data: { id: "conversa-1", sector_id: "fila-suporte", redistribuiu: false },
}));
const get = vi.fn(async (urlLocal: string) => ({ data: h.filas }));

vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (url: string) => get(url),
    put: (url: string, body: unknown) => put(url, body),
  },
}));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({
    user: { id: "u1", support: null },
    activeOrg:
      h.papel === undefined
        ? null
        : { role: h.papel, orgId: "org-1", modulos_ligados: h.modulos },
  }),
}));

import {
  DialogoMoverParaFila,
  ItemMoverParaFila,
  podeMoverParaFila,
} from "@/components/inbox/MoverParaFila";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

function withQuery(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

function withMenu(ui: React.ReactElement) {
  return withQuery(
    <DropdownMenu open>
      <DropdownMenuTrigger asChild>
        <button type="button" data-testid="gatilho-do-menu">
          ⋯
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>{ui}</DropdownMenuContent>
    </DropdownMenu>,
  );
}

beforeEach(() => {
  h.papel = "agent";
  h.modulos = ["setores"];
  put.mockClear();
  get.mockClear();
});

afterEach(() => cleanup());

describe("#3876 — the ⋯ item only exists for those who accept the route", () => {
  it("agent with the module turned on sees the item", () => {
    withMenu(<ItemMoverParaFila encerrada={false} onAbrir={vi.fn()} />);
    expect(screen.getByTestId("acao-mover-para-fila").textContent).toContain("Move to queue");
  });

  it("the separator comes with the item — and disappears together, without doubling the menu", () => {
    const visa = withMenu(<ItemMoverParaFila encerrada={false} onAbrir={vi.fn()} />);
    expect(screen.getByTestId("separador-mover-para-fila")).toBeTruthy();
    visa.unmount();


    h.modulos = [];
    withMenu(<ItemMoverParaFila encerrada={false} onAbrir={vi.fn()} />);
    expect(screen.queryByTestId("acao-mover-para-fila")).toBeNull();
    expect(screen.queryByTestId("separador-mover-para-fila")).toBeNull();
  });

  it("viewer DOES NOT see: route would respond 403", () => {
    h.papel = "viewer";
    withMenu(<ItemMoverParaFila encerrada={false} onAbrir={vi.fn()} />);
    expect(screen.queryByTestId("acao-mover-para-fila")).toBeNull();
  });

  it("Sectors off module DOES NOT see: the route would respond 404", () => {
    h.modulos = [];
    withMenu(<ItemMoverParaFila encerrada={false} onAbrir={vi.fn()} />);
    expect(screen.queryByTestId("acao-mover-para-fila")).toBeNull();
  });

  it("conversation closed DO NOT see: route would respond 409", () => {
    withMenu(<ItemMoverParaFila encerrada onAbrir={vi.fn()} />);
    expect(screen.queryByTestId("acao-mover-para-fila")).toBeNull();
  });

  it("the ruler is the same as the three route refusals", () => {
    expect(podeMoverParaFila({ papel: "agent", modulos: ["setores"], encerrada: false })).toBe(true);
    expect(podeMoverParaFila({ papel: "viewer", modulos: ["setores"], encerrada: false })).toBe(false);
    expect(podeMoverParaFila({ papel: "agent", modulos: [], encerrada: false })).toBe(false);
    expect(podeMoverParaFila({ papel: "agent", modulos: ["setores"], encerrada: true })).toBe(false);


    expect(
      podeMoverParaFila({ papel: "viewer", modulos: ["setores"], encerrada: false, plataformaAdmin: true }),
    ).toBe(true);
    expect(
      podeMoverParaFila({ papel: "viewer", modulos: [], encerrada: true, plataformaAdmin: true }),
    ).toBe(false);
  });
});

describe("#3876 — the dialog writes the PUT queue that already existed", () => {
  it("send PUT .../sector with the chosen sector_id", async () => {
    withQuery(
      <DialogoMoverParaFila
        conversationId="conversa-1"
        filaAtual="fila-comercial"
        aberto
        onAbertoChange={vi.fn()}
      />,
    );

    const support = await screen.findByRole("button", { name: /Suporte/ });
    fireEvent.click(support);
    fireEvent.click(screen.getByRole("button", { name: "Move" }));

    await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
    expect(put).toHaveBeenCalledWith("/api/v1/conversations/conversa-1/sector", {
      sector_id: "fila-suporte",
    });
  });

  it("shows the queue color (migration 9084) and marks the current queue", async () => {
    withQuery(
      <DialogoMoverParaFila
        conversationId="conversa-1"
        filaAtual="fila-comercial"
        aberto
        onAbertoChange={vi.fn()}
      />,
    );

    await screen.findByRole("button", { name: /Comercial/ });
    const point = document.querySelector('[data-cor-da-fila="fila-comercial"]') as HTMLElement | null;
    expect(point).not.toBeNull();
    expect(point?.style.backgroundColor).toBe("rgb(255, 136, 0)");

    expect(document.querySelector('[data-cor-da-fila="fila-suporte"]')).toBeNull();
    expect(screen.getAllByText("Current queue")).toHaveLength(1);
  });

  it("the Move button is disabled until a queue is chosen", async () => {
    withQuery(
      <DialogoMoverParaFila conversationId="conversa-1" filaAtual={null} aberto onAbertoChange={vi.fn()} />,
    );
    const move = await screen.findByRole("button", { name: "Move" });
    expect(move.hasAttribute("disabled")).toBe(true);
    expect(put).not.toHaveBeenCalled();
  });
});
