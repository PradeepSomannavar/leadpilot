import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { CRMSidePanel } from "@/components/inbox/CRMSidePanel";

const CONTACT = "c0000000-0000-4000-8000-000000000001";

const conversation = {
  id: "cv-1",
  organization_id: "org-1",
  contact_id: CONTACT,
  tags: [],
  contacts: { id: CONTACT, display_name: "Fulana", name: null, phone_number: "5511999", tags: [] },
} as unknown as React.ComponentProps<typeof CRMSidePanel>["conversation"];

function leadRow(id: string, pipeline: string, stage: string, status: string) {
  return {
    id, title: "Felipe", status, value_cents: null, currency: null,
    updated_at: "2026-09-15T12:00:00Z", pipeline_id: `p-${id}`, custom_fields: {}, field_defs: [],
    funil_nome: pipeline, etapa_nome: stage,
  };
}

const get = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiClient: { get: (...args: unknown[]) => get(...args), post: vi.fn(), patch: vi.fn() },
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


vi.mock("@/components/inbox/TarefasDaDemanda", () => ({ TarefasDaDemanda: () => null }));
vi.mock("@/hooks/auth/AuthProvider", () => ({ useAuth: () => ({ user: { support: null } }) }));

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <CRMSidePanel conversation={conversation} />
    </QueryClientProvider>,
  );
}

function answer(leads: unknown[]) {
  return { data: { leads, orders: [], activities: [], demandas: [], fatos: [], historico: [] } };
}

beforeEach(() => get.mockReset());

describe("inbox dashboard — recent leads say funnel, stage and translated status", () => {
  it("two leads with the same title show different funnels, and 'Open' instead of 'open'", async () => {
    get.mockResolvedValue(answer([
      leadRow("l-1", "GMN Advogados", "New", "open"),
      leadRow("l-2", "Default", "Qualificação", "won"),
    ]));
    renderPanel();

    const one = await screen.findByTestId("inbox-lead-l-1");
    const two = screen.getByTestId("inbox-lead-l-2");
    expect(one.textContent).toContain("GMN Advogados · New");
    expect(one.textContent).toContain("Open");
    expect(two.textContent).toContain("Default · Qualificação");
    expect(two.textContent).toContain("Won");
    expect(`${one.textContent}${two.textContent}`).not.toMatch(/\b(open|won)\b/);
  });

  it("Long funnel name does not include the step: two lines and the integer in the title", async () => {
    const long = "Funil de Vendas Consultivas B2B";
    get.mockResolvedValue(answer([
      leadRow("l-1", long, "Sent proposal", "open"),
      leadRow("l-2", long, "New", "open"),
    ]));
    renderPanel();

    const row = (await screen.findByTestId("inbox-lead-l-1")).querySelector<HTMLElement>(
      "[title]",
    );
    expect(row?.title).toBe(`${long} · Sent proposal`);
    expect(row?.className).toContain("line-clamp-2");
    expect(row?.className).not.toContain("truncate");
  });

  it("clinic with the vocabulary that the column inherits from e-commerce reads 'Earned', not 'Paid'", async () => {
    const inherited = { lead: "Client", deal: "Pedido", won: "Pago", lost: "Canceled" };
    get.mockResolvedValue(answer([
      { ...leadRow("l-1", "Clínica", "Consulta marcada", "won"), vocabulario: inherited, vocabulary: inherited },
      { ...leadRow("l-2", "Clínica", "Didn't show up", "lost"), vocabulario: inherited, vocabulary: inherited },
    ]));
    renderPanel();

    const one = await screen.findByTestId("inbox-lead-l-1");
    const two = screen.getByTestId("inbox-lead-l-2");
    expect(one.textContent).toContain("Won");
    expect(two.textContent).toContain("Lost");
    expect(`${one.textContent}${two.textContent}`).not.toMatch(/Pago|Cancelado/);
  });

  it("with just one lead, the line also says funnel, stage and translated status", async () => {
    get.mockResolvedValue(answer([leadRow("l-1", "GMN Advogados", "New", "lost")]));
    renderPanel();

    const row = await screen.findByTestId("inbox-lead-unico");
    expect(row.textContent).toContain("GMN Advogados · New");
    expect(row.textContent).toContain("Lost");
    expect(row.textContent).not.toMatch(/\blost\b/);
  });
});
