import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NextRequest } from "next/server";

import { CRMSidePanel } from "@/components/inbox/CRMSidePanel";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/users/nome-do-atendente", () => ({ nomesDosAtendentes: async () => new Map() }));

const ORG = "org-1";
const CONTACT = "c0000000-0000-4000-8000-000000000001";

type Row = Record<string, unknown>;

function value(row: Row, path: string): unknown {
  return path.split(".").reduce<unknown>((acc, part) => (acc as Row | null)?.[part], row);
}

function databaseFalse(tables: Record<string, Row[]>) {
  const selects: string[] = [];
  const from = (table: string) => {
    let rows = [...(tables[table] ?? [])];
    let limit = Infinity;
    const chain = {
      select: (cols: string) => (selects.push(cols), chain),
      eq: (col: string, val: unknown) => ((rows = rows.filter((l) => value(l, col) === val)), chain),
      is: (col: string, val: unknown) => ((rows = rows.filter((l) => (value(l, col) ?? null) === val)), chain),
      not: (col: string, op: string, val: unknown) => ((rows = rows.filter((l) => (value(l, col) ?? null) !== val)), chain),
      order: () => chain,
      limit: (n: number) => ((limit = n), chain),
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      then: (response: (v: unknown) => unknown) => Promise.resolve({ data: rows.slice(0, limit), error: null }).then(response),
    };
    return chain;
  };
  return { auth: { getUser: async () => ({ data: { user: { id: "u-1" } }, error: null }) }, from, selects };
}

describe("crm-summary: the business stage and funnel stages", () => {
  it("returns stage_id and active stages in frame order", async () => {
    const database = databaseFalse({
      contacts: [{ id: CONTACT, organization_id: ORG }],
      crm_leads: [
        {
          id: "l-1", organization_id: ORG, contact_id: CONTACT, title: "Pedido", status: "open",
          value_cents: null, currency: null, updated_at: "2026-09-26T12:00:00.000Z",
          pipeline_id: "p-1", stage_id: "s-dados", custom_fields: {},
          crm_pipelines: {
            name: "Orders", settings: {}, is_archived: false,

            etapas: [
              { id: "s-cancelado", name: "Canceled", position: 3000, is_won: false, is_lost: true, is_archived: false },
              { id: "s-velha", name: "Etapa antiga", position: 1500, is_won: false, is_lost: false, is_archived: true },
              { id: "s-confirmado", name: "Pedido confirmado", position: "2000", is_won: false, is_lost: false, is_archived: false },
              { id: "s-dados", name: "Dados incompletos", position: 1000, is_won: false, is_lost: false, is_archived: false },
            ],
          },
          crm_stages: { name: "Dados incompletos" },
        },
      ],
    });
    vi.mocked(createClient).mockResolvedValue(database as never);

    const { GET } = await import("@/app/api/v1/contacts/[id]/crm-summary/route");
    const response = await GET(new NextRequest(`http://x/api/v1/contacts/${CONTACT}/crm-summary`), {
      params: Promise.resolve({ id: CONTACT }),
    });
    const body = (await response.json()) as { data: { leads: Row[] } };

    expect(response.status).toBe(200);
    const [lead] = body.data.leads;
    expect(lead?.stage_id).toBe("s-dados");
    expect(lead?.etapas_do_funil).toEqual([
      { id: "s-dados", name: "Dados incompletos", is_won: false, is_lost: false },
      { id: "s-confirmado", name: "Pedido confirmado", is_won: false, is_lost: false },
      { id: "s-cancelado", name: "Canceled", is_won: false, is_lost: true },
    ]);
    const select = database.selects.join("|");
    expect(select).toContain("stage_id");
    expect(select).toContain("etapas:crm_stages!crm_stages_pipeline_id_fkey(id, name, position, is_won, is_lost, is_archived)");
  });
});




window.HTMLElement.prototype.scrollIntoView = vi.fn();
window.HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
window.HTMLElement.prototype.setPointerCapture = vi.fn();
window.HTMLElement.prototype.releasePointerCapture = vi.fn();

const get = vi.fn();
const post = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (...args: unknown[]) => get(...args),
    post: (...args: unknown[]) => post(...args),
    patch: vi.fn(),
  },
}));
vi.mock("@/hooks/pipelines/useDefaultPipeline", () => ({ useDefaultPipeline: () => ({ data: null, isError: false }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock("@/hooks/inbox/useConversationTags", () => ({
  useUpdateConversationTags: () => ({ mutate: vi.fn(), isPending: false }),
  useConversationTagVocabulary: () => ({ data: [] }),
}));
vi.mock("@/hooks/contacts/useContactTagVocabulary", () => ({ useContactTagVocabulary: () => ({ data: [] }) }));
vi.mock("@/hooks/contacts/useUpdateContact", () => ({ useUpdateContact: () => ({ mutate: vi.fn(), isPending: false }) }));


vi.mock("@/components/inbox/TarefasDaDemanda", () => ({ TarefasDaDemanda: () => null }));
vi.mock("@/hooks/auth/AuthProvider", () => ({ useAuth: () => ({ user: { support: null } }) }));
vi.mock("@/components/contacts/RoteirosDoContato", () => ({ RoteirosDoContato: () => null }));

const conversation = {
  id: "cv-1",
  organization_id: ORG,
  contact_id: CONTACT,
  tags: [],
  contacts: { id: CONTACT, display_name: "Fulana", name: null, phone_number: "5511999", tags: [] },
} as unknown as React.ComponentProps<typeof CRMSidePanel>["conversation"];

const STAGES = [
  { id: "s-dados", name: "Dados incompletos", is_won: false, is_lost: false },
  { id: "s-confirmado", name: "Pedido confirmado", is_won: false, is_lost: false },
  { id: "s-entregue", name: "Delivered", is_won: true, is_lost: false },
  { id: "s-cancelado", name: "Canceled", is_won: false, is_lost: true },
];

function summary(lead: Row) {
  return {
    data: {
      leads: [
        {
          id: "l-1", title: "Pedido", status: "open", value_cents: null, currency: null,
          updated_at: "2026-09-26T12:00:00Z", pipeline_id: "p-1", custom_fields: {}, field_defs: [],
          funil_nome: "Orders", etapa_nome: "Dados incompletos",
          ...lead,
        },
      ],
      orders: [],
      activities: [],
      demandas: [],
    },
  };
}

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <CRMSidePanel conversation={conversation} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  post.mockResolvedValue({ data: { updated_count: 1 } });
});

describe("Conversation Dashboard — Funnel Stage", () => {
  it("moves along the same path as the board and rereads the summary", async () => {
    get.mockResolvedValue(summary({ stage_id: "s-dados", etapas_do_funil: STAGES }));
    renderPanel();
    const user = userEvent.setup();

    const selector = await screen.findByRole("combobox", { name: "Pipeline stage" });
    expect(selector.textContent).toContain("Dados incompletos");

    await user.click(selector);
    const options = (await screen.findAllByRole("option")).map((o) => o.textContent);
    expect(options).toEqual(["Dados incompletos", "Pedido confirmado", "Delivered", "Canceled"]);

    const readingsBefore = get.mock.calls.length;
    await user.click(screen.getByRole("option", { name: "Pedido confirmado" }));

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/api/v1/leads/bulk", {
        action: "move",
        lead_ids: ["l-1"],
        params: { stage_id: "s-confirmado" },
      }),
    );

    await waitFor(() => expect(get.mock.calls.length).toBeGreaterThan(readingsBefore));
  });

  it("choosing the loss stage opens the funnel reason, loses with it and re-reads the summary", async () => {
    get.mockResolvedValue(
      summary({ stage_id: "s-dados", etapas_do_funil: STAGES, motivos_de_perda: ["preço", "sumiu"] }),
    );
    renderPanel();
    const user = userEvent.setup();

    await user.click(await screen.findByRole("combobox", { name: "Pipeline stage" }));
    await user.click(await screen.findByRole("option", { name: "Canceled" }));


    expect(post).not.toHaveBeenCalled();
    await user.click(await screen.findByRole("radio", { name: "preço" }));
    expect(screen.getByRole("radio", { name: "sumiu" })).toBeTruthy();

    const readingsBefore = get.mock.calls.length;
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/api/v1/leads/l-1/lose", { lost_reason: "preço" }),
    );
    expect(post).not.toHaveBeenCalledWith("/api/v1/leads/bulk", expect.anything());
    await waitFor(() => expect(get.mock.calls.length).toBeGreaterThan(readingsBefore));
  });

  it("choosing the stage in which the business is already does not call the route", async () => {
    get.mockResolvedValue(summary({ stage_id: "s-dados", etapas_do_funil: STAGES }));
    renderPanel();
    const user = userEvent.setup();

    await user.click(await screen.findByRole("combobox", { name: "Pipeline stage" }));
    await user.click(await screen.findByRole("option", { name: "Dados incompletos" }));
    expect(post).not.toHaveBeenCalled();
  });

  it("refusal of the route (e.g.: mandatory fields of the stage) does not say that it has been updated", async () => {
    const { toast } = await import("sonner");
    vi.mocked(toast.success).mockClear();
    post.mockRejectedValue(
      Object.assign(new Error("Preencha os campos obrigatórios antes de continuar: CPF."), {
        code: "required_fields_missing",
        status: 422,
      }),
    );
    get.mockResolvedValue(summary({ stage_id: "s-dados", etapas_do_funil: STAGES }));
    renderPanel();
    const user = userEvent.setup();

    await user.click(await screen.findByRole("combobox", { name: "Pipeline stage" }));
    await user.click(await screen.findByRole("option", { name: "Pedido confirmado" }));

    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Pipeline stage" })).not.toBeDisabled());
    expect(toast.success).not.toHaveBeenCalled();
    expect(screen.getByRole("combobox", { name: "Pipeline stage" }).textContent).toContain("Dados incompletos");
  });

  it("answer without funnel steps does not draw empty selector", async () => {
    get.mockResolvedValue(summary({}));
    renderPanel();


    await waitFor(() => expect(screen.getByTestId("inbox-campos-lead").textContent).toContain("Orders"));
    expect(screen.queryByTestId("inbox-etapa-do-negocio")).toBeNull();
  });
});
