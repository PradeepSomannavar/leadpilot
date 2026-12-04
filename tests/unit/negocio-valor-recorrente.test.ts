import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";



vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useLocaleDeData: () => undefined }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/leads/activity-emitter", () => ({
  emitLeadActivity: vi.fn(async () => ({ ok: true })),
  stageChangeReason: () => "movido",
}));
vi.mock("@/lib/leads/activity-write-failure", () => ({
  registraFalhaDeAtividade: vi.fn(async () => undefined),
}));
vi.mock("@/lib/atendimento/origem", () => ({ observeServiceOrigin: async () => "humano" }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc: async () => ({ error: null }) }),
}));
vi.mock("@/lib/mcp/conferencia-de-campos", () => ({
  conferirCamposPersonalizados: vi.fn(async () => ({ custom_fields: undefined, recusados: [] })),
}));



vi.mock("@hello-pangea/dnd", () => ({
  DragDropContext: ({ children }: { children: unknown }) => children,
  Droppable: ({ children }: { children: (p: unknown) => unknown }) =>
    children({ innerRef: () => undefined, droppableProps: {}, placeholder: null }),
  Draggable: ({ children }: { children: (p: unknown, s: unknown) => unknown }) =>
    children({ innerRef: () => undefined, draggableProps: {}, dragHandleProps: {} }, { isDragging: false }),
}));
vi.mock("@/components/kanban/KanbanCardActions", () => ({ KanbanCardActions: () => null }));
vi.mock("@/components/kanban/NextActionSlot", () => ({ NextActionSlot: () => null }));
vi.mock("@/components/kanban/ReactivationSlot", () => ({ ReactivationSlot: () => null }));
vi.mock("@/components/kanban/ConversaSlot", () => ({ ConversaSlot: () => null }));
vi.mock("@/components/kanban/ScoreSlot", () => ({ ScoreSlot: () => null }));
vi.mock("@/components/kanban/OwnerBadge", () => ({ OwnerBadge: () => null }));
vi.mock("@/components/kanban/ContatoNoCard", () => ({ ContatoNoCard: () => null }));
vi.mock("@/components/kanban/TarefasNoCard", () => ({ TarefasNoCard: () => null }));

import { createLeadHandler, updateLeadHandler } from "@/app/api/v1/leads/_handler";
import { KanbanCard } from "@/components/kanban/KanbanCard";
import { CRMSidePanel } from "@/components/inbox/CRMSidePanel";
import { UltimasCompras } from "@/components/contacts/UltimasCompras";
import { buildCardInput } from "@/lib/kanban/card-state";
import { montarCompras, type LeadGanhoRow } from "@/lib/leads/compras-do-contato";
import {
  PERIODICIDADE_PADRAO,
  lerRecorrenciaDoFormulario,
  recorrenciaParaGravar,
  rotuloDaRecorrencia,
} from "@/lib/leads/valor-recorrente";
import { crmUpdateLead } from "@/lib/mcp/tools/leads";
import { createLeadSchema, updateLeadSchema } from "@/lib/schemas/leads";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import type { Lead } from "@/lib/types/leads";

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PIPELINE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const STAGE = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const LEAD = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";


const SETUP = 300000;
const MONTHLYFEE = 50000;



describe("the schema accepts a single AND recurring value, without adding", () => {
  it("keep the two separate — 3000 of setup + 500/month do not turn into 3500", () => {
    const parsed = createLeadSchema.parse({
      pipeline_id: PIPELINE,
      stage_id: STAGE,
      title: "Clínica Vida Odonto — implantação + gestão",
      value_cents: SETUP,
      recurring_value_cents: MONTHLYFEE,
      recurring_period: PERIODICIDADE_PADRAO,
      recurring_months: 12,
    });

    expect(parsed.value_cents).toBe(SETUP);
    expect(parsed.recurring_value_cents).toBe(MONTHLYFEE);
    expect(parsed.recurring_period).toBe("monthly");
    expect(parsed.recurring_months).toBe(12);

    expect(parsed.value_cents).not.toBe(SETUP + MONTHLYFEE);
  });

  it("refuses recurring value NEGATIVE — monthly fee is money", () => {
    const refusal = createLeadSchema.safeParse({
      pipeline_id: PIPELINE,
      stage_id: STAGE,
      title: "Negócio com mensalidade negativa",
      recurring_value_cents: -1,
    });
    expect(refusal.success, "o schema aceitou recorrente negativo").toBe(false);

    const inPatch = updateLeadSchema.safeParse({ recurring_value_cents: -500 });
    expect(inPatch.success, "o PATCH aceitou recorrente negativo").toBe(false);
  });

  it("refuses periodicity that v1 does not know and zero duration", () => {
    const base = { pipeline_id: PIPELINE, stage_id: STAGE, title: "Deal" };
    expect(createLeadSchema.safeParse({ ...base, recurring_period: "yearly" }).success).toBe(false);
    expect(createLeadSchema.safeParse({ ...base, recurring_months: 0 }).success).toBe(false);
  });

  it("backwards compatible: without the new fields, nothing appears and the single value remains the same", () => {
    const parsed = createLeadSchema.parse({
      pipeline_id: PIPELINE,
      stage_id: STAGE,
      title: "Negócio só com setup",
      value_cents: SETUP,
    });
    expect(parsed.value_cents).toBe(SETUP);
    expect(parsed.recurring_value_cents).toBeUndefined();
    expect(parsed.recurring_period).toBeUndefined();
    expect(parsed.recurring_months).toBeUndefined();


    expect(updateLeadSchema.safeParse({ value_cents: SETUP }).success).toBe(true);

    expect(updateLeadSchema.safeParse({ recurring_value_cents: null }).success).toBe(true);
  });
});



describe("the appellant's rule (pure)", () => {
  it("recurring without periodicity is born MONTHLY, and null clears the entire trio", () => {
    expect(recorrenciaParaGravar({ recurring_value_cents: MONTHLYFEE })).toEqual({
      recurring_value_cents: MONTHLYFEE,
      recurring_period: "monthly",
      recurring_months: null,
    });
    expect(recorrenciaParaGravar({ recurring_value_cents: null, recurring_months: 12 })).toEqual({
      recurring_value_cents: null,
      recurring_period: null,
      recurring_months: null,
    });
  });

  it("reads what the person types in the organization's currency (the 3-form ruler)", () => {


    expect(lerRecorrenciaDoFormulario("1.500,00", "12", "BRL")).toEqual({
      ok: true,
      trio: { recurring_value_cents: 150000, recurring_period: "monthly", recurring_months: 12 },
    });

    expect(lerRecorrenciaDoFormulario("  ", "", "BRL")).toEqual({
      ok: true,
      trio: { recurring_value_cents: null, recurring_period: null, recurring_months: null },
    });


    expect(lerRecorrenciaDoFormulario("", "12", "BRL")).toEqual({
      ok: false,
      campo: "valor",
      motivo: "duracao_sem_mensalidade",
    });
    expect(lerRecorrenciaDoFormulario("500,00", "12 meses", "BRL")).toEqual({
      ok: false,
      campo: "meses",
      motivo: "duracao_invalida",
    });
    expect(lerRecorrenciaDoFormulario("500,00", "0", "BRL")).toEqual({
      ok: false,
      campo: "meses",
      motivo: "duracao_invalida",
    });
  });

  it("write the label for those who sell each month and don't invent one for those who don't have one", () => {
    const label = rotuloDaRecorrencia(MONTHLYFEE, "monthly", "BRL", { semCentavos: true });
    expect(label).toMatch(/500\/month$/);
    expect(label).toMatch(/^R\$\s*500\/month$/);
    expect(rotuloDaRecorrencia(null, null, "BRL")).toBeNull();
  });
});




function supabaseOfCreation() {
  const inserted: Record<string, unknown>[] = [];
  const chain = (table: string) => {
    const answer = () => {
      if (table === "crm_stages") {
        return { data: { id: STAGE, pipeline_id: PIPELINE, organization_id: ORG }, error: null };
      }
      if (table === "organizations") return { data: { currency: "BRL" }, error: null };
      return { data: null, error: null };
    };
    const q: Record<string, unknown> = {
      select: () => q,
      eq: () => q,
      is: () => q,
      order: () => q,
      limit: () => q,
      maybeSingle: async () => answer(),
      single: async () => ({ data: { ...inserted.at(-1), id: LEAD }, error: null }),
      insert: (row: Record<string, unknown>) => {
        inserted.push(row);
        return q;
      },
    };
    return q;
  };
  return { cliente: { from: (t: string) => chain(t) } as never, inseridos: inserted };
}


function supabaseOfEdit(state: Record<string, unknown>) {
  const database: Record<string, unknown> = { ...state };
  const updates: Record<string, unknown>[] = [];
  const from = (table: string) => {
    if (table !== "crm_leads") throw new Error(`tabela inesperada: ${table}`);
    return {
      select: () => {
        const reading: Record<string, unknown> = {};
        reading.eq = () => reading;
        reading.maybeSingle = async () => ({ data: { ...database }, error: null });
        return reading;
      },
      update: (values: Record<string, unknown>) => {
        updates.push(values);
        const write: Record<string, unknown> = {};
        write.eq = () => write;
        write.select = () => write;
        write.maybeSingle = async () => {
          Object.assign(database, values);
          return { data: { ...database }, error: null };
        };
        return write;
      },
    };
  };
  return {
    cliente: {
      from,
      rpc: () => ({ then: (fn: (r: { error: null }) => void) => Promise.resolve(fn({ error: null })) }),
    } as never,
    banco: database,
    atualizacoes: updates,
  };
}

const ctx: HandlerCtx = {
  organization_id: ORG,
  actor: { type: "user", id: "11111111-1111-4111-8111-111111111111" },
  requestId: "req-3602",
  idioma: "en",
};

const EXISTING = {
  id: LEAD,
  organization_id: ORG,
  contact_id: null,
  pipeline_id: PIPELINE,
  stage_id: STAGE,
  status: "open",
  title: "Clínica Vida Odonto",
  description: null,
  value_cents: SETUP,
  currency: "BRL",
  expected_close_date: null,
  owner_user_id: null,
  owner_agent_id: null,
  owner_kind: null,
  tags: [],
  custom_fields: {},
  recurring_value_cents: null,
  recurring_period: null,
  recurring_months: null,
  updated_at: "2026-10-01T12:00:00.000Z",
};

describe("the handler records the unique and recurring value, without adding", () => {
  beforeEach(() => vi.clearAllMocks());

  it("creation: INSERT carries both values and the periodicity", async () => {
    const db = supabaseOfCreation();
    await createLeadHandler(db.cliente, ctx, {
      pipeline_id: PIPELINE,
      stage_id: STAGE,
      title: "Clínica Vida Odonto — implantação + gestão",
      value_cents: SETUP,
      recurring_value_cents: MONTHLYFEE,
      recurring_period: PERIODICIDADE_PADRAO,
      recurring_months: 12,
      source: "manual",
      tags: [],
    });

    const row = db.inseridos.at(-1)!;
    expect(row.value_cents).toBe(SETUP);
    expect(row.recurring_value_cents).toBe(MONTHLYFEE);
    expect(row.recurring_period).toBe("monthly");
    expect(row.recurring_months).toBe(12);

    expect(row.value_cents).not.toBe(SETUP + MONTHLYFEE);
  });

  it("creation without recurring remains identical to today (null columns)", async () => {
    const db = supabaseOfCreation();
    await createLeadHandler(db.cliente, ctx, {
      pipeline_id: PIPELINE,
      stage_id: STAGE,
      title: "Negócio só com setup",
      value_cents: SETUP,
      source: "manual",
      tags: [],
    });

    const row = db.inseridos.at(-1)!;
    expect(row.value_cents).toBe(SETUP);
    expect(row.recurring_value_cents).toBeNull();
    expect(row.recurring_period).toBeNull();
    expect(row.recurring_months).toBeNull();
  });

  it("edit: PATCH takes the recurring and does not touch the unique value", async () => {
    const db = supabaseOfEdit(EXISTING);
    await updateLeadHandler(db.cliente, ctx, LEAD, {
      recurring_value_cents: MONTHLYFEE,
      recurring_months: 6,
    });

    const patch = db.atualizacoes.at(-1)!;
    expect(patch.recurring_value_cents).toBe(MONTHLYFEE);
    expect(patch.recurring_period).toBe("monthly");
    expect(patch.recurring_months).toBe(6);
    expect(patch).not.toHaveProperty("value_cents");
    expect(db.banco.value_cents).toBe(SETUP);
  });

  it("edit: null recurring clears periodicity and duration (no orphan in the bank)", async () => {
    const db = supabaseOfEdit({
      ...EXISTING,
      recurring_value_cents: MONTHLYFEE,
      recurring_period: "monthly",
      recurring_months: 12,
    });
    await updateLeadHandler(db.cliente, ctx, LEAD, { recurring_value_cents: null });

    const patch = db.atualizacoes.at(-1)!;
    expect(patch.recurring_value_cents).toBeNull();
    expect(patch.recurring_period).toBeNull();
    expect(patch.recurring_months).toBeNull();
  });

  it("partial edition: sending only the duration does not delete the recorded monthly fee", async () => {
    const db = supabaseOfEdit({
      ...EXISTING,
      recurring_value_cents: MONTHLYFEE,
      recurring_period: "monthly",
      recurring_months: 12,
    });
    await updateLeadHandler(db.cliente, ctx, LEAD, { recurring_months: 24 });

    expect(db.banco.recurring_value_cents).toBe(MONTHLYFEE);
    expect(db.banco.recurring_period).toBe("monthly");
    expect(db.banco.recurring_months).toBe(24);
  });

  it("partial edition: sending only the monthly fee does not erase the recorded duration", async () => {
    const db = supabaseOfEdit({
      ...EXISTING,
      recurring_value_cents: MONTHLYFEE,
      recurring_period: "monthly",
      recurring_months: 12,
    });
    await updateLeadHandler(db.cliente, ctx, LEAD, { recurring_value_cents: 60000 });

    expect(db.banco.recurring_value_cents).toBe(60000);
    expect(db.banco.recurring_months).toBe(12);
  });
});



function lead(extra: Partial<Lead> = {}): Lead {
  return {
    id: LEAD,
    organization_id: ORG,
    pipeline_id: PIPELINE,
    stage_id: STAGE,
    contact_id: null,
    title: "Clínica Vida Odonto",
    description: null,
    status: "open",
    lost_reason: null,
    position_in_stage: 1000,
    value_cents: SETUP,
    currency: "BRL",
    owner_user_id: null,
    owner_kind: null,
    owner_agent_id: null,
    expected_close_date: null,
    tags: [],
    custom_fields: {},
    stage_changed_at: "2026-10-01T12:00:00.000Z",
    created_at: "2026-10-01T12:00:00.000Z",
    updated_at: "2026-10-01T12:00:00.000Z",
    ...(extra as object),
  } as unknown as Lead;
}

describe("the funnel card", () => {
  function buildCard(l: Lead) {
    const card = buildCardInput(l, { stageName: "Negociação", ownerNames: new Map() });
    return render(createElement(KanbanCard, { card, lead: l, index: 0, pipelineId: PIPELINE }));
  }

  it("shows R$3,000 + R$500/month — both, not the sum", () => {
    const withRecorrente = lead({
      recurring_value_cents: MONTHLYFEE,
      recurring_period: "monthly",
      recurring_months: 12,
    });
    buildCard(withRecorrente);
    const value = screen.getByTestId("card-valor");
    expect(value).toHaveTextContent(/3\.000/);
    expect(value).toHaveTextContent(/500\/month/);

    expect(value).not.toHaveTextContent(/3\.500/);
  });

  it("business with only unique value continues with today's line", () => {
    buildCard(lead());
    const value = screen.getByTestId("card-valor");
    expect(value).toHaveTextContent(/3\.000/);
    expect(value).not.toHaveTextContent(/month/);
  });
});

describe("the service side panel", () => {
  const CONTACT_ID = "c0000000-0000-4000-8000-000000000001";
  const get = vi.hoisted(() => vi.fn());

  vi.mock("@/lib/api/client", () => ({
    apiClient: { get: (...a: unknown[]) => get(...a), post: vi.fn(), patch: vi.fn() },
  }));
  vi.mock("@/hooks/pipelines/useDefaultPipeline", () => ({ useDefaultPipeline: () => ({ data: null, isError: false }) }));
  vi.mock("@/hooks/inbox/useConversationTags", () => ({
    useUpdateConversationTags: () => ({ mutate: vi.fn(), isPending: false }),
    useConversationTagVocabulary: () => ({ data: [] }),
  }));
  vi.mock("@/hooks/contacts/useContactTagVocabulary", () => ({ useContactTagVocabulary: () => ({ data: [] }) }));
  vi.mock("@/hooks/contacts/useUpdateContact", () => ({ useUpdateContact: () => ({ mutate: vi.fn(), isPending: false }) }));
  vi.mock("@/hooks/contacts/useContact", () => ({
    useContact: () => ({
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
      data: {
        data: {
          id: CONTACT_ID,
          name: "Joana Prado",
          display_name: null,
          email: null,
          phone_number: null,
          birthdate: null,
          tags: [],
          source: "manual",
          source_metadata: {},
          custom_fields: {},
          created_at: "2026-01-01T10:00:00Z",
          last_activity_at: null,
          first_service_at: null,
          is_blocked: false,
          is_personal: false,
          is_anonymized: false,
          ai_opt_out: false,
          address_book_name: null,
          anonymized_at: null,
          conversa: null,
        },
      },
    }),
  }));


  vi.mock("@/components/inbox/TarefasDaDemanda", () => ({ TarefasDaDemanda: () => null }));
  vi.mock("@/hooks/auth/AuthProvider", () => ({
    useAuth: () => ({
      user: { is_platform_admin: false, support: null },
      activeOrg: { orgId: "org-1", role: "agent", cliente_pela_agenda: false },
    }),
  }));
  vi.mock("@/hooks/contacts/useHierarquiaDoAnuncio", () => ({ useHierarquiaDoAnuncio: () => ({ data: null }) }));
  vi.mock("@/hooks/contacts/useUnblockContact", () => ({ useUnblockContact: () => ({ mutate: vi.fn(), isPending: false }) }));
  vi.mock("@/hooks/contacts/usePersonalContact", () => ({
    useMarkPersonalContact: () => ({ mutate: vi.fn(), isPending: false }),
    useUnmarkPersonalContact: () => ({ mutate: vi.fn(), isPending: false }),
  }));
  vi.mock("@/hooks/contacts/useAlwaysHumanContact", () => ({
    useMarkAlwaysHumanContact: () => ({ mutate: vi.fn(), isPending: false }),
    useUnmarkAlwaysHumanContact: () => ({ mutate: vi.fn(), isPending: false }),
  }));
  vi.mock("@/components/contacts/CartaoDaCarteira", () => ({ CartaoDaCarteira: () => null }));
  vi.mock("@/components/contacts/PropostasDeDado", () => ({ PropostasDeDado: () => null }));
  vi.mock("@/components/contacts/RoteirosDoContato", () => ({ RoteirosDoContato: () => null }));
  vi.mock("@/components/kanban/ConversaNoDossie", () => ({ ConversaNoDossie: () => null }));
  vi.mock("@/components/contacts/TimelineView", () => ({ TimelineView: () => null }));
  vi.mock("@/components/contacts/EditContactDialog", () => ({ EditContactDialog: () => null }));
  vi.mock("@/components/contacts/AnonymizeDialog", () => ({ AnonymizeDialog: () => null }));
  vi.mock("@/components/modulos/FichasDoModulo", () => ({ FichasDoModulo: () => null }));
  vi.mock("@/components/voice/DialButton", () => ({ DialButton: () => null }));

  const conversation = {
    id: "cv-1",
    organization_id: "org-1",
    contact_id: CONTACT_ID,
    tags: [],
    contacts: { id: CONTACT_ID, display_name: "Fulana", name: null, phone_number: "5511999", tags: [] },
  } as unknown as React.ComponentProps<typeof CRMSidePanel>["conversation"];

  const rowLead = (id: string, extra: Record<string, unknown>) => ({
    id,
    title: "Clínica Vida Odonto",
    status: "open",
    value_cents: SETUP,
    currency: "BRL",
    updated_at: "2026-10-01T12:00:00.000Z",
    pipeline_id: PIPELINE,
    custom_fields: {},
    field_defs: [],
    funil_nome: "Clínica",
    etapa_nome: "Negociação",
    ...extra,
  });

  beforeEach(() => {
    get.mockReset();
    get.mockImplementation((url: string) => {
      if (String(url).includes("/compras")) return Promise.resolve({ data: { compras: [] } });
      if (String(url).includes("/crm-summary")) {
        return Promise.resolve({
          data: {
            leads: [
              rowLead("l-recorrente", {
                recurring_value_cents: MONTHLYFEE,
                recurring_period: "monthly",
                recurring_months: 12,
              }),
              rowLead("l-unico", { title: "Negócio só com setup", value_cents: 120000 }),
            ],
            orders: [],
            activities: [],
            demandas: [],
          },
        });
      }
      return Promise.resolve({ data: { leads: [], orders: [], activities: [], demandas: [] } });
    });
  });

  it("the business list shows both values, and the single value remains as it was", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(createElement(QueryClientProvider, { client: qc }, createElement(CRMSidePanel, { conversation: conversation })));

    await waitFor(() => expect(screen.getByTestId("inbox-lead-l-recorrente")).toBeTruthy());
    const withRecorrente = screen.getByTestId("inbox-lead-l-recorrente");
    expect(withRecorrente).toHaveTextContent(/3\.000/);


    expect(withRecorrente).toHaveTextContent(/500,00\/month/);

    const onlyUnique = screen.getByTestId("inbox-lead-l-unico");
    expect(onlyUnique).toHaveTextContent(/1\.200/);
    expect(onlyUnique).not.toHaveTextContent(/month/);
  });
});



describe("the contact's last purchase", () => {
  const gain: LeadGanhoRow = {
    id: "l-ganho",
    pipeline_id: PIPELINE,
    title: "Implantação + gestão",
    status: "won",
    value_cents: SETUP,
    currency: "BRL",
    closed_at: "2026-10-01T12:00:00.000Z",
    custom_fields: {},
    recurring_value_cents: MONTHLYFEE,
    recurring_period: "monthly",
    recurring_months: 12,
  } as LeadGanhoRow;

  const purchases = montarCompras([gain]);

  it("shows the setup and the monthly fee on the same line", () => {
    expect(purchases[0]!.recurring_value_cents).toBe(MONTHLYFEE);

    render(createElement(UltimasCompras, { compras: purchases }));
    const row = screen.getByTestId("compra-l-ganho");
    expect(row).toHaveTextContent(/3\.000/);
    expect(row).toHaveTextContent(/500,00\/month/);
  });
});

describe("the agent by MCP", () => {
  beforeEach(() => vi.clearAllMocks());

  it("records the recurring and returns the new fields in the lead", async () => {
    const db = supabaseOfEdit(EXISTING);
    const mcpCtx = {
      supabase: db.cliente,
      organizationId: ORG,
      actor: { type: "agent", id: "agente-1" },
      requestId: "req-mcp-3602",
      idioma: "en",
    } as never;

    const answer = (await crmUpdateLead.handler(
      { lead_id: LEAD, recurring_value_cents: MONTHLYFEE, recurring_period: PERIODICIDADE_PADRAO },
      mcpCtx,
    )) as { lead: Record<string, unknown> };

    expect(db.atualizacoes.at(-1)!.recurring_value_cents).toBe(MONTHLYFEE);
    expect(answer.lead.recurring_value_cents).toBe(MONTHLYFEE);
    expect(answer.lead.recurring_period).toBe("monthly");
  });

  it("CONTROL: business without recurring returns null — does not invent monthly fees", async () => {
    const db = supabaseOfEdit(EXISTING);
    const mcpCtx = {
      supabase: db.cliente,
      organizationId: ORG,
      actor: { type: "agent", id: "agente-1" },
      requestId: "req-mcp-3602b",
      idioma: "en",
    } as never;

    const answer = (await crmUpdateLead.handler(
      { lead_id: LEAD, title: "Clínica Vida Odonto (renomeado)" },
      mcpCtx,
    )) as { lead: Record<string, unknown> };

    expect(answer.lead.recurring_value_cents).toBeNull();
  });
});
