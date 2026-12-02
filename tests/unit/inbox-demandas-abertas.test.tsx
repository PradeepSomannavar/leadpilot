import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { CRMSidePanel } from "@/components/inbox/CRMSidePanel";

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <CRMSidePanel conversation={conversation} />
    </QueryClientProvider>,
  );
  return { ...view, mudarConversa: (next: React.ComponentProps<typeof CRMSidePanel>["conversation"]) => view.rerender(
    <QueryClientProvider client={client}><CRMSidePanel conversation={next} /></QueryClientProvider>,
  ) };
}

const CONTACT = "c0000000-0000-4000-8000-000000000001";

const conversation = {
  id: "cv-1",
  organization_id: "org-1",
  contact_id: CONTACT,
  tags: [],


  contacts: { id: CONTACT, display_name: "Fulana", name: null, phone_number: "5511999", tags: [] },
} as unknown as React.ComponentProps<typeof CRMSidePanel>["conversation"];

const ANSWER = {
  leads: [
    {
      id: "l-1",
      title: "Negócio existente",
      status: "open",
      value_cents: 10_000,
      currency: "BRL",
      updated_at: "2026-08-01T00:00:00Z",
    },
  ],
  orders: [],
  activities: [],
  demandas: [
    {
      id: "d-1",
      aberta_em: new Date(Date.now() - 5 * 3_600_000).toISOString(),
      origem: "inbound",
      estado: "aberta",
      proximo_passo: null,
      proximo_passo_em: null,
      prazo_em: null,
    },
    {
      id: "d-2",
      aberta_em: new Date(Date.now() - 2 * 3_600_000).toISOString(),
      origem: "handoff",
      estado: "em_atendimento",
      proximo_passo: "Ligar amanhã de manhã",
      proximo_passo_em: "2026-08-08T12:00:00Z",
      prazo_em: null,
    },
  ],
};

const get = vi.fn();
const patch = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (...args: unknown[]) => get(...args),
    post: vi.fn(),
    patch: (...args: unknown[]) => patch(...args),
  },
}));
vi.mock("@/hooks/pipelines/useDefaultPipeline", () => ({
  useDefaultPipeline: () => ({ data: null, isError: false }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/hooks/inbox/useConversationTags", () => ({
  useUpdateConversationTags: () => ({ mutate: vi.fn(), isPending: false }),
  useConversationTagVocabulary: () => ({ data: [] }),
}));
vi.mock("@/hooks/contacts/useContactTagVocabulary", () => ({
  useContactTagVocabulary: () => ({ data: [] }),
}));
vi.mock("@/hooks/contacts/useUpdateContact", () => ({
  useUpdateContact: () => ({ mutate: vi.fn(), isPending: false }),
}));

beforeEach(() => {
  get.mockReset();
  patch.mockReset();
  patch.mockResolvedValue({ data: { id: "d-1" } });
});

describe("inbox panel — open demands", () => {
  it("distinguishes the demand WITHOUT a next step from that which has", async () => {
    get.mockResolvedValue({ data: ANSWER });
    renderPanel();

    await waitFor(() => expect(screen.getByTestId("inbox-demandas")).toBeTruthy());



    const without = await screen.findAllByTestId("demanda-sem-proximo-passo");
    const withValue = screen.getAllByTestId("demanda-com-proximo-passo");
    expect(without.length).toBe(1);
    expect(withValue.length).toBe(1);
  });

  it("the absence of the next step is said in WRITING, not just by color", async () => {
    get.mockResolvedValue({ data: ANSWER });
    renderPanel();

    const without = await screen.findByTestId("demanda-sem-proximo-passo");
    expect(without.textContent).toMatch(/No next step set/i);


    const withValue = await screen.findByTestId("demanda-com-proximo-passo");
    expect(withValue.textContent).toMatch(/ligar amanhã de manhã/i);
  });

  it("reading that FAILS does not become 'no open demand'", async () => {
    get.mockRejectedValue(new Error("500"));
    renderPanel();

    const section = await screen.findByTestId("inbox-demandas");
    await waitFor(() => expect(section.textContent).toMatch(/Couldn't read this data\./i));


    expect(section.textContent).not.toMatch(/No open cases/i);
  });

  it("contact WITHOUT open demand says this — and doesn’t disappear from the screen", async () => {
    get.mockResolvedValue({ data: { ...ANSWER, demandas: [] } });
    renderPanel();

    const section = await screen.findByTestId("inbox-demandas");
    await waitFor(() => expect(section.textContent).toMatch(/No open cases/i));


    expect(screen.queryByTestId("demanda-sem-proximo-passo")).toBeNull();
  });

  it("demand WITHOUT next step offers the way out; the one that HAS, no", async () => {
    get.mockResolvedValue({ data: ANSWER });
    renderPanel();
    const without = await screen.findByTestId("demanda-sem-proximo-passo");
    const withValue = screen.getByTestId("demanda-com-proximo-passo");
    expect(without.querySelector('[data-testid="marcar-proximo-passo"]')).toBeTruthy();
    expect(withValue.querySelector('[data-testid="marcar-proximo-passo"]')).toBeNull();
  });

  it("mark the next step RECORD and replay from the server", async () => {
    get.mockResolvedValue({ data: ANSWER });
    renderPanel();
    const without = await screen.findByTestId("demanda-sem-proximo-passo");

    await userEvent.click(without.querySelector('[data-testid="marcar-proximo-passo"]')!);
    const field = await screen.findByTestId("campo-proximo-passo");
    await userEvent.type(field, "Enviar a segunda via do boleto");
    const callsBefore = get.mock.calls.length;
    await userEvent.click(screen.getByTestId("salvar-proximo-passo"));

    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    const [route, body] = patch.mock.calls[0] as [string, Record<string, unknown>];
    expect(route).toBe("/api/v1/demandas/d-1");
    expect(body.proximo_passo).toBe("Enviar a segunda via do boleto");


    await waitFor(() => expect(get.mock.calls.length).toBeGreaterThan(callsBefore));
  });

  it("Failed to save DOES NOT close the field — text cannot evaporate", async () => {
    get.mockResolvedValue({ data: ANSWER });
    patch.mockRejectedValueOnce(new Error("500"));
    renderPanel();
    const without = await screen.findByTestId("demanda-sem-proximo-passo");
    await userEvent.click(without.querySelector('[data-testid="marcar-proximo-passo"]')!);
    await userEvent.type(await screen.findByTestId("campo-proximo-passo"), "Ligar amanhã");
    await userEvent.click(screen.getByTestId("salvar-proximo-passo"));

    await waitFor(() => expect(patch).toHaveBeenCalled());

    const field = (await screen.findByTestId("campo-proximo-passo")) as HTMLInputElement;
    expect(field.value).toBe("Ligar amanhã");
  });

  it("demand comes BEFORE the business — it is the unit (ch. 5)", async () => {
    get.mockResolvedValue({ data: ANSWER });
    renderPanel();

    const section = await screen.findByTestId("inbox-demandas");
    const leads = screen.getByText("Recent deals");


    const position = section.compareDocumentPosition(leads);
    expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});



vi.mock("@/components/inbox/TarefasDaDemanda", () => ({ TarefasDaDemanda: () => null }));
vi.mock("@/hooks/auth/AuthProvider", () => ({ useAuth: () => ({ user: { support: null } }) }));


describe("outcome — draft only crosses a transitory gap in the same context", () => {
  const answer = (revision: number) => ({ ...ANSWER, demandas: [{ ...ANSWER.demandas[0], revision }] });
  it("null→same conversation preserves choice and observed review; conflict does not renew CAS", async () => {
    get.mockResolvedValue({ data: answer(1) });
    const view = renderPanel();
    await userEvent.click(await screen.findByRole("button", { name: "Close case" }));
    await userEvent.selectOptions(screen.getByLabelText("Case outcome"), "perdida");
    view.mudarConversa(null);
    expect(screen.queryByLabelText("Case outcome")).toBeNull();
    get.mockResolvedValue({ data: answer(2) });
    view.mudarConversa({ ...conversation!, service_revision: 2 });
    expect((await screen.findByLabelText("Case outcome") as HTMLSelectElement).value).toBe("perdida");
    patch.mockRejectedValueOnce(new Error("409 service_stale"));
    await userEvent.click(screen.getByRole("button", { name: "Confirm outcome" }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith("/api/v1/demandas/d-1", { action: "encerrar", desfecho: "perdida", expected_revision: 1 }));
    expect((screen.getByLabelText("Case outcome") as HTMLSelectElement).value).toBe("perdida");
    const { toast } = await import("sonner");
    expect(toast.error).toHaveBeenCalledWith("We couldn't close it. Cancel this edit and open it again to review the outcome.");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await userEvent.click(screen.getByRole("button", { name: "Close case" }));
    await userEvent.click(screen.getByRole("button", { name: "Confirm outcome" }));
    await waitFor(() => expect(patch).toHaveBeenLastCalledWith("/api/v1/demandas/d-1", { action: "encerrar", desfecho: "resolvida", expected_revision: 2 }));
  });
  it.each(["conversa", "contato"])("real exchange of %s discards draft, without displaying or reusing", async (kind) => {
    get.mockResolvedValue({ data: answer(1) });
    const view = renderPanel();
    await userEvent.click(await screen.findByRole("button", { name: "Close case" }));
    await userEvent.selectOptions(screen.getByLabelText("Case outcome"), "perdida");
    view.mudarConversa(null);
    view.mudarConversa(kind === "conversa" ? { ...conversation!, id: "cv-2" } : { ...conversation!, contact_id: "outro", contacts: { ...conversation!.contacts!, id: "outro" } });
    await screen.findByRole("button", { name: "Close case" });
    expect(screen.queryByLabelText("Case outcome")).toBeNull();
    view.mudarConversa(conversation);
    await screen.findByRole("button", { name: "Close case" });
    expect(screen.queryByLabelText("Case outcome")).toBeNull();
    expect(patch).not.toHaveBeenCalled();
  });
});

it("shows contact enrichment and hides it when switching to another conversation", async () => {
  get.mockResolvedValue({ data: { ...ANSWER, enrichment: { name: "Empresa enriquecida", category: "Clínica", address: "Rua Exemplo", website: "https://example.com", maps_url: "javascript:alert(1)", rating: 4.9, reviews: 123, emails: ["comercial@example.com"], socials: ["https://instagram.com/exemplo", "javascript:alert(1)"], collected_at: "2026-09-16T12:00:00Z" } } });
  const view = renderPanel();
  expect(await screen.findByText("Empresa enriquecida")).toBeTruthy();
  expect(screen.getByRole("link", { name: "example.com" }).getAttribute("href")).toBe("https://example.com/");
  expect(screen.queryByRole("link", { name: "View on Google Maps" })).toBeNull();
  expect(screen.getByText("comercial@example.com")).toBeTruthy();
  view.mudarConversa({ ...conversation!, contacts: { ...conversation!.contacts!, is_anonymized: true } });
  expect(screen.queryByText("Empresa enriquecida")).toBeNull();
  get.mockImplementation(() => new Promise(() => {}));
  view.mudarConversa({ ...conversation!, id: "cv-2", contacts: { ...conversation!.contacts!, id: "contact-2" } });
  expect(screen.queryByText("Empresa enriquecida")).toBeNull();
});
