import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { CRMSidePanel } from "@/components/inbox/CRMSidePanel";
import { ApiError } from "@/lib/api/types";

const state = vi.hoisted(() => ({ papel: "agent" as "agent" | "viewer" }));
const get = vi.hoisted(() => vi.fn());
const post = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (...args: unknown[]) => get(...args),
    post: (...args: unknown[]) => post(...args),
    patch: vi.fn(),
  },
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
    activeOrg: { orgId: "org-1", name: "Org", role: state.papel },
  }),
}));


vi.mock("@/components/contacts/RoteirosDoContato", () => ({ RoteirosDoContato: () => null }));


vi.mock("@/components/contacts/CartaoDaCarteira", () => ({ CartaoDaCarteira: () => null }));


window.HTMLElement.prototype.scrollIntoView = vi.fn();
window.HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
window.HTMLElement.prototype.setPointerCapture = vi.fn();
window.HTMLElement.prototype.releasePointerCapture = vi.fn();

const CONTACT = "c0000000-0000-4000-8000-000000000001";

const conversation = {
  id: "cv-1",
  organization_id: "org-1",
  contact_id: CONTACT,
  tags: [],
  contacts: { id: CONTACT, display_name: "Fulana", name: null, phone_number: "5511999", tags: [] },
} as unknown as React.ComponentProps<typeof CRMSidePanel>["conversation"];

type Row = Record<string, unknown>;


function lead(
  id: string,
  pipelineId: string,
  pipeline: string,
  stage: string,
  status: string,
): Row {
  return {
    id,
    title: "Felipe",
    status,
    value_cents: null,
    currency: null,
    updated_at: "2026-09-15T12:00:00Z",
    pipeline_id: pipelineId,
    stage_id: "s-1",
    custom_fields: {},
    field_defs: [],
    funil_nome: pipeline,
    etapa_nome: stage,
    etapas_do_funil: [{ id: "s-1", name: stage, is_won: false, is_lost: false }],
  };
}

function summary(leads: Row[]) {
  return { data: { leads, orders: [], activities: [], demandas: [], fatos: [], historico: [] } };
}

const DESTINATIONS = [
  {
    id: "p-2",
    name: "Funil Destino",
    stages: [{ id: "s-2", name: "New", position: 1000, is_won: false, is_lost: false }],
  },
];

function implementarReadings(leadsCurrent: () => Row[]) {
  get.mockImplementation(async (url: string) =>
    String(url).endsWith("/clone")
      ? { data: { pipelines: DESTINATIONS } }
      : summary(leadsCurrent()),
  );
}

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <CRMSidePanel conversation={conversation} />
    </QueryClientProvider>,
  );
}


const readingsDoSummary = () =>
  get.mock.calls.filter((c) => String(c[0]).includes("crm-summary")).length;



const INITIAL = [
  lead("l-1", "p-1", "Source", "New", "open"),
  lead("l-0", "p-0", "Outro funil", "New", "open"),
];

beforeEach(() => {
  state.papel = "agent";
  get.mockReset();
  post.mockReset();
});

describe("inbox panel — Take to another funnel", () => {
  it("1. the action appears in the active lead, next to 'Funnel stage'", async () => {
    get.mockResolvedValue(summary(INITIAL));
    renderPanel();

    await screen.findByTestId("inbox-lead-l-1");
    const action = screen.getByTestId("inbox-levar-para-outro-funil");
    expect(action.textContent).toContain("Move to another pipeline");

    expect(screen.getByRole("combobox", { name: "Pipeline stage" })).toBeTruthy();
  });

  it("2. the dialog only lists valid destination funnels — the current one is left out", async () => {
    implementarReadings(() => INITIAL);
    renderPanel();
    const user = userEvent.setup();

    await user.click(await screen.findByTestId("inbox-levar-para-outro-funil"));

    const selector = await screen.findByRole("combobox", { name: "Destination pipeline" });
    await user.click(selector);
    const options = (await screen.findAllByRole("option")).map((o) => o.textContent);
    expect(options).toEqual(["Funil Destino"]);
    expect(options).not.toContain("Source");

    expect(get).toHaveBeenCalledWith("/api/v1/leads/l-1/clone");
  });

  it("3. confirm reloads the panel: the new business becomes ACTIVE and the origin appears closed", async () => {
    let current = INITIAL;
    implementarReadings(() => current);
    post.mockImplementation(async () => {

      current = [
        lead("l-2", "p-2", "Funil Destino", "New", "open"),
        lead("l-1", "p-1", "Source", "Lost", "lost"),
        lead("l-0", "p-0", "Outro funil", "New", "open"),
      ];
      return { data: { lead: {}, origem: {} } };
    });
    renderPanel();
    const user = userEvent.setup();

    await screen.findByTestId("inbox-lead-l-1");
    const readingsBefore = readingsDoSummary();

    await user.click(screen.getByTestId("inbox-levar-para-outro-funil"));
    await user.click(await screen.findByRole("combobox", { name: "Destination pipeline" }));
    await user.click(await screen.findByRole("option", { name: "Funil Destino" }));
    await user.click(screen.getByRole("button", { name: "Confirm" }));


    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/api/v1/leads/l-1/clone", { pipeline_id: "p-2" }),
    );

    await waitFor(() => expect(readingsDoSummary()).toBeGreaterThan(readingsBefore));

    const newValue = await screen.findByTestId("inbox-lead-l-2");
    expect(newValue.getAttribute("aria-pressed")).toBe("true");
    expect(newValue.textContent).toContain("Funil Destino · New");
    expect(newValue.textContent).toContain("Open");

    const origin = screen.getByTestId("inbox-lead-l-1");
    expect(origin.getAttribute("aria-pressed")).toBe("false");
    expect(origin.textContent).toContain("Lost");
  });

  it("4. without permission to move the deal, the action does not appear", async () => {
    state.papel = "viewer";
    get.mockResolvedValue(summary(INITIAL));
    renderPanel();


    await screen.findByTestId("inbox-lead-l-1");
    expect(screen.queryByTestId("inbox-levar-para-outro-funil")).toBeNull();
  });

  it("5. the route error becomes a toast (same as the board) and the dialog remains open", async () => {
    const { toast } = await import("sonner");
    vi.mocked(toast.error).mockClear();
    vi.mocked(toast.success).mockClear();
    implementarReadings(() => INITIAL);
    post.mockRejectedValue(
      new ApiError(
        422,
        "pipeline_no_lost_stage",
        undefined,
        "req-1",
        "O funil de origem não tem etapa de perda.",
      ),
    );
    renderPanel();
    const user = userEvent.setup();

    await user.click(await screen.findByTestId("inbox-levar-para-outro-funil"));
    await user.click(await screen.findByRole("combobox", { name: "Destination pipeline" }));
    await user.click(await screen.findByRole("option", { name: "Funil Destino" }));
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(vi.mocked(toast.error)).toHaveBeenCalled());
    expect(vi.mocked(toast.success)).not.toHaveBeenCalled();

    expect(screen.getByRole("button", { name: "Confirm" })).toBeTruthy();
  });
});
