import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { CRMSidePanel } from "@/components/inbox/CRMSidePanel";

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <CRMSidePanel conversation={conversation} />
    </QueryClientProvider>,
  );
}

const CONTACT = "c0000000-0000-4000-8000-000000000001";

const conversation = {
  id: "cv-1",
  organization_id: "org-1",
  contact_id: CONTACT,
  tags: [],
  contacts: { id: CONTACT, display_name: "Fulana", name: null, phone_number: "5511999", tags: [] },
} as unknown as React.ComponentProps<typeof CRMSidePanel>["conversation"];

const LEAD = {
  id: "l-1",
  title: "Negócio existente",
  status: "open",
  value_cents: 10_000,
  currency: "BRL",
  updated_at: "2026-08-01T00:00:00Z",
  pipeline_id: "p-1",
  description: null,
  tags: [],
  expected_close_date: null,
  custom_fields: { empresa: "ACME" },
  field_defs: [{ key: "empresa", label: "Business", type: "text" as const }],
};

const ANSWER = {
  leads: [LEAD],
  orders: [],
  activities: [],
  demandas: [],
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
const STAGE = {
  id: "s-1", organization_id: "org-1", pipeline_id: "p-1", name: "New", slug: "novo",
  position: 1000, color: null, is_won: false, is_lost: false, is_archived: false,
  expected_duration_hours: null,
};
vi.mock("@/hooks/pipelines/useDefaultPipeline", () => ({
  useDefaultPipeline: () => ({
    data: {
      pipeline: {
        id: "p-1", organization_id: "org-1", name: "Pipeline", slug: "funil", description: null,
        is_default: true, is_archived: false, position: 1000, vocabulary: {}, settings: {},
      },
      stages: [STAGE],
    },
    isError: false,
    isLoading: false,
  }),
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
  patch.mockResolvedValue({ data: { ...LEAD } });
});

describe("inbox panel — lead fields", () => {
  it("shows ONLY the funnel fields — title and value do not enter this bar", async () => {
    get.mockResolvedValue({ data: ANSWER });
    renderPanel();

    const section = await screen.findByTestId("inbox-campos-lead");
    expect(section.querySelector("#title")).toBeNull();
    expect(section.querySelector("#valueReais")).toBeNull();

    const company = await screen.findByLabelText("Business");
    expect((company as HTMLInputElement).value).toBe("ACME");
  });

  it("funnel without extra fields says this — doesn't invent the standard form", async () => {
    get.mockResolvedValue({
      data: { ...ANSWER, leads: [{ ...LEAD, field_defs: [] }] },
    });
    renderPanel();

    const section = await screen.findByTestId("inbox-campos-lead");
    await waitFor(() => expect(section.textContent).toMatch(/This pipeline has no extra fields\./i));
    expect(screen.queryByLabelText("Business")).toBeNull();
  });

  it("recording sends the custom field in the lead's PATCH", async () => {
    get.mockResolvedValue({ data: ANSWER });
    renderPanel();

    const company = await screen.findByLabelText("Business");
    await userEvent.clear(company);
    await userEvent.type(company, "Nova Co");
    const callsBefore = get.mock.calls.length;
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(patch).toHaveBeenCalled());
    const [route, body] = patch.mock.calls[0] as [string, Record<string, unknown>];
    expect(route).toBe("/api/v1/leads/l-1");
    expect(body.custom_fields).toEqual({ empresa: "Nova Co" });
    await waitFor(() => expect(get.mock.calls.length).toBeGreaterThan(callsBefore));
  });

  it("two deals: exchanging the selected exchanges the form", async () => {
    get.mockResolvedValue({
      data: {
        ...ANSWER,
        leads: [
          LEAD,
          {
            ...LEAD,
            id: "l-2",
            title: "Outro negócio",
            custom_fields: {},
            field_defs: LEAD.field_defs,
          },
        ],
      },
    });
    renderPanel();

    await screen.findByTestId("inbox-lead-l-1");
    expect((screen.getByLabelText("Business") as HTMLInputElement).value).toBe("ACME");
    await userEvent.click(screen.getByTestId("inbox-lead-l-2"));
    expect((screen.getByLabelText("Business") as HTMLInputElement).value).toBe("");
  });

  it("reading that FAILS does not become 'No business.'", async () => {
    get.mockRejectedValue(new Error("500"));
    renderPanel();

    const section = await screen.findByTestId("inbox-campos-lead");
    await waitFor(() => expect(section.textContent).toMatch(/Couldn't read this data\./i));
    expect(section.textContent).not.toMatch(/No deals/i);
  });
});

describe("inbox panel — the button says what it does (issue #908)", () => {


  it("the button it creates is called 'New business' — and opens the creation dialog", async () => {
    get.mockResolvedValue({ data: ANSWER });
    renderPanel();

    const button = await screen.findByRole("button", { name: "New deal" });
    expect(screen.queryByRole("button", { name: "Lead" })).toBeNull();



    await userEvent.click(button);
    expect(await screen.findByRole("dialog", { name: "New deal" })).toBeTruthy();
  });
});



vi.mock("@/components/inbox/TarefasDaDemanda", () => ({ TarefasDaDemanda: () => null }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({ user: { support: null } }),
  useActiveOrg: () => ({ currency: "BRL", country: null }),
}));
