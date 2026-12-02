import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LinhaDeVocabulario } from "@/lib/schemas/tags";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { PainelDeTags } from "@/app/app/settings/tags/_painel";

const row = (tag: string): LinhaDeVocabulario => ({
  tag,
  uso_em_contatos: 1,
  uso_em_leads: 0,
  uso_em_conversas: 0,
  em_regras: 0,
  cor: null,
  descricao: null,
  no_vocabulario: true,
});


const IN_SERVER = ["zeta-em-outra-pagina"];

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const search = new URL(url, "http://x").searchParams.get("busca") ?? "";
      const achadas = IN_SERVER.filter((t) => t.includes(search.toLowerCase())).map(row);
      return new Response(JSON.stringify({ data: achadas }), { status: 200 });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function build() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <PainelDeTags tags={[row("alfa"), row("beta")]} idioma="en" paginado />
    </QueryClientProvider>,
  );
}

function open(action: "Merge" | "Rename") {
  fireEvent.click(screen.getAllByRole("button", { name: action })[0]!);
}

const NOTICE_NONEXISTENT = /That tag doesn't exist/;
const NOTICE_JUNTA = /This name already exists in the vocabulary/;

describe("join on paginated screen", () => {
  it("⭐ destination that does not exist on any page: warns and stops Confirm", async () => {
    build();
    open("Merge");
    fireEvent.change(screen.getByLabelText("Target tag"), { target: { value: "nao-existe" } });
    expect(await screen.findByText(NOTICE_NONEXISTENT)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Confirm" })).toHaveProperty("disabled", true);
  });

  it("destination that exists on ANOTHER page: without warning, Confirm free", async () => {
    build();
    open("Merge");
    fireEvent.change(screen.getByLabelText("Target tag"), {
      target: { value: "Zeta-em-outra-pagina" },
    });
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Confirm" })).toHaveProperty("disabled", false),
    );
    expect(screen.queryByText(NOTICE_NONEXISTENT)).toBeNull();
  });

  it("destination that is ON THIS page: without warning", async () => {
    build();
    open("Merge");
    fireEvent.change(screen.getByLabelText("Target tag"), { target: { value: "beta" } });
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByText(NOTICE_NONEXISTENT)).toBeNull();
  });
});

describe("rename on paged screen (#2801)", () => {
  it("⭐ merge warning appears when name exists on ANOTHER page", async () => {
    build();
    open("Rename");
    fireEvent.change(screen.getByLabelText("New name"), { target: { value: "zeta-em-outra-pagina" } });
    expect(await screen.findByText(NOTICE_JUNTA)).toBeTruthy();
  });

  it("real new name: no warning", async () => {
    build();
    open("Rename");
    fireEvent.change(screen.getByLabelText("New name"), { target: { value: "gama-nova" } });
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByText(NOTICE_JUNTA)).toBeNull();
  });
});
