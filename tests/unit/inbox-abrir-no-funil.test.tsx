import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { readFileSync } from "node:fs";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...p}>
      {children}
    </a>
  ),
}));

const get = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api/client", () => ({
  apiClient: { get: (...args: unknown[]) => get(...args), post: vi.fn(), patch: vi.fn() },
}));
vi.mock("@/hooks/pipelines/useDefaultPipeline", () => ({
  useDefaultPipeline: () => ({ data: null, isError: false }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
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
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({
    user: { support: null, is_platform_admin: false },
    activeOrg: { orgId: "org-1", name: "Org", role: "agent" },
  }),
}));
vi.mock("@/components/contacts/RoteirosDoContato", () => ({ RoteirosDoContato: () => null }));


vi.mock("@/components/contacts/CartaoDaCarteira", () => ({ CartaoDaCarteira: () => null }));

import { CRMSidePanel } from "@/components/inbox/CRMSidePanel";

const CONTACT = "c0000000-0000-4000-8000-000000000001";

const conversation = {
  id: "cv-1",
  organization_id: "org-1",
  contact_id: CONTACT,
  tags: [],
  contacts: { id: CONTACT, display_name: "Fulana", name: null, phone_number: "5511999", tags: [] },
} as unknown as React.ComponentProps<typeof CRMSidePanel>["conversation"];

const DEAL = {
  id: "l-1",
  title: "Felipe",
  status: "open",
  value_cents: null,
  currency: null,
  updated_at: "2026-09-15T12:00:00Z",
  pipeline_id: "p-1",
  stage_id: "s-1",
  custom_fields: {},
  field_defs: [],
  funil_nome: "Source",
  etapa_nome: "New",
  etapas_do_funil: [{ id: "s-1", name: "New", is_won: false, is_lost: false }],
};

function renderPanel(leads: unknown[] = [DEAL]) {
  get.mockResolvedValue({ data: { leads, orders: [], activities: [], demandas: [], fatos: [], historico: [] } });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <CRMSidePanel conversation={conversation} />
    </QueryClientProvider>,
  );
}

describe("contact panel — Open in funnel (#3004)", () => {
  it("points to the ACTIVE business funnel chart, with the business identified", async () => {
    renderPanel();

    const shortcut = await screen.findByTestId("inbox-abrir-no-funil");


    expect(shortcut).toHaveAttribute("href", "/app/pipelines/p-1?lead=l-1");
    expect(shortcut.textContent).toContain("Open in pipeline");
  });

  it("without business in contact, don't invent shortcuts", async () => {
    renderPanel([]);

    expect(await screen.findByText("Fulana")).toBeInTheDocument();
    expect(screen.queryByTestId("inbox-abrir-no-funil")).toBeNull();
  });
});

describe("funnel route consumes ?lead=", () => {
  it("the page passes `?lead=` as `leadInicial` to the board", () => {
    const source = readFileSync("app/app/pipelines/[id]/_client.tsx", "utf8");
    expect(source).toMatch(/leadInicial=\{searchParams\.get\("lead"\)\}/);
  });
});
