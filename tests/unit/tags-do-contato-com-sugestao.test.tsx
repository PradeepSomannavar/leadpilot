import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { ContactTagsEditor } from "@/components/inbox/ContactTagsEditor";
import { ProvedorDeCoresDasEtiquetas } from "@/components/tags/CoresDasEtiquetas";

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({ activeOrg: { orgId: "org-1" } }),
}));

const get = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiClient: { get: (...args: unknown[]) => get(...args), post: vi.fn(), patch: vi.fn() },
}));
const mutate = vi.fn();
vi.mock("@/hooks/contacts/useUpdateContact", () => ({
  useUpdateContact: () => ({ mutate, isPending: false }),
}));

const ORG = "org-1";

beforeEach(() => {
  get.mockReset();
  mutate.mockReset();
});

describe("ContactTagsEditor", () => {
  it("oferece as tags existentes que o contato ainda não tem, e clicar grava", async () => {
    get.mockResolvedValue({ data: ["google", "vip"] });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ContactTagsEditor entityId="c-1" orgId={ORG} tags={["vip"]} />
      </QueryClientProvider>,
    );

    const sugestao = await screen.findByRole("button", { name: "+ google" }, { timeout: 5000 });
    expect(get).toHaveBeenCalledWith("/api/v1/contact-tags");
    expect(screen.queryByRole("button", { name: "+ vip" })).toBeNull();

    await userEvent.click(sugestao);

    expect(mutate).toHaveBeenCalledWith({ tags: ["vip", "google"] });
  });

  it("tag do vocabulário em caixa mista não vira chip para quem já a tem", async () => {
    get.mockResolvedValue({ data: ["VIP", "google"] });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ContactTagsEditor entityId="c-1" orgId={ORG} tags={["vip"]} />
      </QueryClientProvider>,
    );

    await screen.findByRole("button", { name: "+ google" }, { timeout: 5000 });
    expect(screen.queryByRole("button", { name: /\+ ?VIP/i })).toBeNull();
  });

  it("digitar a variante de uma tag que o contato já tem não grava a segunda", async () => {
    get.mockResolvedValue({ data: [] });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ContactTagsEditor entityId="c-1" orgId={ORG} tags={["VIP"]} />
      </QueryClientProvider>,
    );

    await userEvent.type(screen.getByLabelText("Add tag to contact"), "vip");
    await userEvent.click(screen.getByRole("button", { name: "Add tag" }));

    expect(mutate).not.toHaveBeenCalled();
  });

  it("contato com a tag em caixa mista não recebe o chip da versão minúscula", async () => {
    get.mockResolvedValue({ data: ["vip", "google"] });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ContactTagsEditor entityId="c-1" orgId={ORG} tags={["VIP"]} />
      </QueryClientProvider>,
    );

    await screen.findByRole("button", { name: "+ google" }, { timeout: 5000 });
    expect(screen.queryByRole("button", { name: /\+ ?vip/i })).toBeNull();
  });

  it("lista crua da fonte: o chip já mostra a forma que o clique grava, uma vez só", async () => {
    get.mockResolvedValue({ data: ["VIP", "vip", "Google "] });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ContactTagsEditor entityId="c-1" orgId={ORG} tags={["cliente"]} />
      </QueryClientProvider>,
    );

    const google = await screen.findByRole("button", { name: "+ google" }, { timeout: 5000 });
    expect(screen.getAllByRole("button", { name: /^\+ ?vip$/i })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "+ vip" })).toBeTruthy();

    await userEvent.click(google);

    expect(mutate).toHaveBeenCalledWith({ tags: ["cliente", "google"] });
  });

  it("a sugestão mostra a cor da etiqueta, e não desenha nada quando ela não tem cor", async () => {
    get.mockImplementation(async (url: string) =>
      url === "/api/v1/tags/cores"
        ? { data: [{ tag: "google", cor: "#e35537" }] }
        : { data: ["google", "vip"] },
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ProvedorDeCoresDasEtiquetas>
          <ContactTagsEditor entityId="c-1" orgId={ORG} tags={["cliente"]} />
        </ProvedorDeCoresDasEtiquetas>
      </QueryClientProvider>,
    );

    const google = await screen.findByRole("button", { name: "+ google" }, { timeout: 5000 });
    const ponto = google.querySelector('[data-ponto-da-etiqueta="google"]');
    expect(ponto).not.toBeNull();
    expect(ponto?.getAttribute("style") ?? "").toMatch(/rgb\(227,\s*85,\s*55\)|#e35537/i);

    // A que não tem cor continua sem ponto: um ponto cinza ao lado de cada
    // etiqueta transformaria "não escolhi" em "escolhi cinza".
    const vip = screen.getByRole("button", { name: "+ vip" });
    expect(vip.querySelector("[data-ponto-da-etiqueta]")).toBeNull();
  });
});
