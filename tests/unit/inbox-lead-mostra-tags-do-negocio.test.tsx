import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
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

function leadRow(id: string, tags: string[] | null) {
  return {
    id, title: "Felipe", status: "open", value_cents: null, currency: null,
    updated_at: "2026-09-15T12:00:00Z", pipeline_id: `p-${id}`, custom_fields: {}, field_defs: [],
    funil_nome: "Sales", etapa_nome: "Sent proposal", tags,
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

describe("inbox panel — business tags", () => {
  it("with just one business, shows the business tags along with the funnel and stage", async () => {
    get.mockResolvedValue(answer([leadRow("l-1", ["cliente-vip", "tenis-corrida-01"])]));
    renderPanel();

    const row = await screen.findByTestId("inbox-lead-unico");
    const tags = within(row).getByTestId("inbox-lead-tags");
    expect(tags.textContent).toContain("tenis-corrida-01");
    expect(tags.textContent).toContain("cliente-vip");
  });

  it("with multiple businesses, each one shows ITS tags", async () => {
    get.mockResolvedValue(answer([leadRow("l-1", ["tenis-corrida-01"]), leadRow("l-2", ["ventilador-mesa-02"])]));
    renderPanel();

    const one = await screen.findByTestId("inbox-lead-l-1");
    const two = screen.getByTestId("inbox-lead-l-2");
    expect(within(one).getByTestId("inbox-lead-tags").textContent).toContain("tenis-corrida-01");
    expect(one.textContent).not.toContain("ventilador-mesa-02");
    expect(within(two).getByTestId("inbox-lead-tags").textContent).toContain("ventilador-mesa-02");
  });

  it("business without tags (or null tags) does not draw the empty line", async () => {
    get.mockResolvedValue(answer([leadRow("l-1", null)]));
    renderPanel();

    await screen.findByTestId("inbox-lead-unico");
    expect(screen.queryByTestId("inbox-lead-tags")).toBeNull();
  });

  it("the panel route carries the business tags column", () => {
    const route = readFileSync("app/api/v1/contacts/[id]/crm-summary/route.ts", "utf8");
    const cols = route.match(/const LEAD_COLS =\s*\n?\s*"([^"]+)"/)?.[1] ?? "";
    expect(cols.split(",").map((c) => c.trim())).toContain("tags");
  });
});
