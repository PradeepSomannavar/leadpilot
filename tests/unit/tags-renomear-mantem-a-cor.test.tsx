import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

import type { LinhaDeVocabulario } from "@/lib/schemas/tags";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));



const gets = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/client", () => ({
  apiClient: { get: (...args: unknown[]) => gets(...args), post: vi.fn(), patch: vi.fn() },
}));


vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({ activeOrg: { orgId: "org-1", role: "manager" } }),
}));

import { ChipDeEtiqueta } from "@/components/tags/ChipDeEtiqueta";
import { ProvedorDeCoresDasEtiquetas } from "@/components/tags/CoresDasEtiquetas";
import { CHAVES_COM_NOME_DE_ETIQUETA, PainelDeTags } from "@/app/app/settings/tags/_painel";
import { SeletorDeCorDaEtiqueta } from "@/components/tags/SeletorDeCorDaEtiqueta";

const WORK: LinhaDeVocabulario = {
  tag: "obra",
  uso_em_contatos: 3,
  uso_em_leads: 0,
  uso_em_conversas: 1,
  em_regras: 0,
  cor: "#0091ff",
  descricao: null,
  no_vocabulario: true,
};


let renamed = false;
let invalidadas: MockInstance<QueryClient["invalidateQueries"]>;

const readingsOfColors = () =>
  gets.mock.calls.filter(([url]) => url === "/api/v1/tags/cores").length;

const pintado = (el: HTMLElement) => (el.getAttribute("style") ?? "").replace(/\s/g, "");

beforeEach(() => {
  toast.success.mockReset();
  toast.error.mockReset();
  gets.mockReset();
  renamed = false;
  gets.mockImplementation(async (url: string) =>
    url === "/api/v1/tags/cores"
      ? { data: renamed ? [{ tag: "obra-nova", cor: "#0091ff" }] : [{ tag: "obra", cor: "#0091ff" }] }
      : { data: [] },
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async (urlLocal: string, init?: { body?: string }) => {
      const body = JSON.parse(init?.body ?? "{}") as { acao?: string };


      if (body.acao === "renomear") renamed = true;
      return new Response(
        JSON.stringify({ data: { alterou: true, contatos: 1, leads: 0, conversas: 0, regras: 0 } }),
        { status: 200 },
      );
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function build(tags: LinhaDeVocabulario[] = [WORK]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  invalidadas = vi.spyOn(client, "invalidateQueries");
  render(
    <QueryClientProvider client={client}>
      <ProvedorDeCoresDasEtiquetas>
        { }
        <ChipDeEtiqueta tag="obra-nova" />
        <PainelDeTags tags={tags} idioma="en" />
      </ProvedorDeCoresDasEtiquetas>
    </QueryClientProvider>,
  );
}

function renameTo(newName: string) {
  fireEvent.click(screen.getByRole("button", { name: "Rename" }));
  fireEvent.change(screen.getByLabelText("New name"), { target: { value: newName } });
  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
}

describe("rename a colored label (#2771)", () => {
  it("⭐ after the rename, the color CONTINUES on the new label, without F5", async () => {
    build();


    await waitFor(() => expect(readingsOfColors()).toBe(1));

    const chip = screen.getByText("obra-nova");
    expect(pintado(chip)).not.toContain("background-color");

    renameTo("obra-nova");
    await waitFor(() => expect(toast.success).toHaveBeenCalled());


    await waitFor(() => expect(readingsOfColors()).toBeGreaterThan(1), { timeout: 4000 });
    await waitFor(
      () => expect(pintado(screen.getByText("obra-nova"))).toMatch(/rgb\(0,\s*145,\s*255\)|#0091ff/i),
      { timeout: 4000 },
    );
  });

  it("deleting also removes the entry from the map — same invalidation", async () => {
    build();
    await waitFor(() => expect(readingsOfColors()).toBe(1));

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());

    await waitFor(() => expect(readingsOfColors()).toBeGreaterThan(1), { timeout: 4000 });
  });
});

describe("rename/merge/delete relay all cache that stores the tag name", () => {
  const keysInvalidadas = () =>
    invalidadas.mock.calls.map(([filter]) => JSON.stringify(filter?.queryKey));

  it.each(["Rename", "Merge", "Delete"])("%s invalidates conversations, contacts, vocabularies and funnel", async (button) => {

    build([WORK, { ...WORK, tag: "casa", cor: null }]);
    fireEvent.click(screen.getAllByRole("button", { name: button })[0]!);
    if (button === "Rename") {
      fireEvent.change(screen.getByLabelText("New name"), { target: { value: "obra-nova" } });
    }
    if (button === "Merge") {
      fireEvent.change(screen.getByLabelText("Target tag"), { target: { value: "casa" } });
    }
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());

    for (const key of [
      ["conversations"],
      ["conversation"],
      ["conversation-tag-vocabulary"],
      ["contacts"],
      ["contact"],
      ["contact-tag-vocabulary"],
      ["board"],
    ]) {
      expect(keysInvalidadas()).toContain(JSON.stringify(key));
    }
    expect(CHAVES_COM_NOME_DE_ETIQUETA).toHaveLength(7);
  });
});

describe("color trigger in the editor", () => {
  it("it's 28x28 on the desktop (size=sm's `lg:h-8` doesn't survive) and 44x44 below `lg`, as the touch asks", () => {
    render(<SeletorDeCorDaEtiqueta cor={null} onChange={() => {}} />);
    const classes = screen.getByRole("button", { name: "Tag color" }).className.split(/\s+/);
    expect(classes).toContain("lg:h-7");
    expect(classes).toContain("lg:w-7");
    expect(classes).not.toContain("lg:h-8");
    expect(classes).toContain("h-11");
    expect(classes).toContain("w-11");
  });
});

describe("the join warning before click (#2801)", () => {
  const NOTICE =
    "This name already exists in the vocabulary — confirming will merge the two tags into one.";
  const VIP: LinhaDeVocabulario = { ...WORK, tag: "vip", cor: null };

  it("changing just the box on the label itself DOES NOT warn of the junction; the name of ANOTHER warns", () => {
    build([WORK, VIP]);
    fireEvent.click(screen.getAllByRole("button", { name: "Rename" })[0]!);
    const field = screen.getByLabelText("New name");


    fireEvent.change(field, { target: { value: "OBRA" } });
    expect(screen.queryByText(NOTICE)).toBeNull();


    fireEvent.change(field, { target: { value: "VIP" } });
    expect(screen.getByText(NOTICE)).toBeTruthy();
  });
});
