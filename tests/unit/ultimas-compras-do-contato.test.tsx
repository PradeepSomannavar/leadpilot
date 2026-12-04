import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CRMSidePanel } from "@/components/inbox/CRMSidePanel";
import { UltimasCompras } from "@/components/contacts/UltimasCompras";
import {
  camposDoNegocioDosFunis,
  montarCompras,
  somenteCompras,
  valorLegivel,
  type LeadGanhoRow,
} from "@/lib/leads/compras-do-contato";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useLocaleDeData: () => undefined }));

/* ------- the pure rule ------- */


const PIPELINE_TRAVEL = {
  settings: {
    fields: [
      { key: "destino", label: "Destino", type: "text" },
      { key: "hospedagem", label: "Hospedagem", type: "text" },

      { key: "cpf", label: "CPF", type: "text", escopo: "contato" },
    ],
  },
};
const PIPELINE_PACKAGES = { settings: { fields: [{ key: "destino", label: "Destino", type: "text" }] } };

const gainsMaceio: LeadGanhoRow = {
  id: "l-maceio",
  pipeline_id: "p-viagens",
  title: "Pacote Maceió",
  status: "won",
  value_cents: 250_000,
  currency: "BRL",
  closed_at: "2026-05-10T12:00:00Z",
  custom_fields: { destino: "Maceió", hospedagem: "Hotel Ponta Verde" },
  crm_pipelines: PIPELINE_TRAVEL,
};


const gainsNatal: LeadGanhoRow = {
  id: "l-natal",
  pipeline_id: "p-pacotes",
  title: "Pacote Natal",
  status: "won",
  value_cents: 120_000,
  currency: "BRL",
  closed_at: "2026-08-01T12:00:00Z",
  custom_fields: { destino: "Natal" },
  crm_pipelines: PIPELINE_PACKAGES,
};

const inProgress: LeadGanhoRow = {
  id: "l-aberto",
  pipeline_id: "p-viagens",
  title: "Orçamento Chapada",
  status: "open",
  value_cents: 90_000,
  currency: "BRL",
  closed_at: null,
  custom_fields: { destino: "Chapada" },
  crm_pipelines: PIPELINE_TRAVEL,
};

const lost: LeadGanhoRow = {
  id: "l-perdida",
  pipeline_id: "p-viagens",
  title: "Orçamento Recife",
  status: "lost",
  value_cents: 80_000,
  currency: "BRL",
  closed_at: "2026-07-01T12:00:00Z",
  custom_fields: { destino: "Recife" },
  crm_pipelines: PIPELINE_TRAVEL,
};

describe("the rule: the only WIN business is purchase", () => {
  it("Lists earnings from TWO funnels, from most recent to oldest", () => {
    const ids = somenteCompras([gainsMaceio, inProgress, gainsNatal, lost]).map((r) => r.id);
    expect(ids).toEqual(["l-natal", "l-maceio"]);
  });

  it("CONTROL: in progress and lost do not enter", () => {
    const ids = somenteCompras([gainsMaceio, inProgress, gainsNatal, lost]).map((r) => r.id);
    expect(ids).not.toContain("l-aberto");
    expect(ids).not.toContain("l-perdida");
  });

  it("no choice saved, default: no extra fields on line", () => {
    const purchases = montarCompras([gainsMaceio, gainsNatal]);
    expect(purchases).toHaveLength(2);
    expect(purchases.every((c) => c.campos.length === 0)).toBe(true);
  });

  it("with a saved choice, the fields appear with the funnel label and business value", () => {

    const [first] = montarCompras([gainsNatal], ["destino", "hospedagem"]);
    expect(first!.campos).toEqual([{ chave: "destino", rotulo: "Destino", valor: "Natal" }]);
    const [withTwo] = montarCompras([gainsMaceio], ["destino", "hospedagem"]);
    expect(withTwo!.campos.map((c) => c.rotulo)).toEqual(["Destino", "Hospedagem"]);
  });

  it("options field shows the LABEL of the option, not the recorded value", () => {
    const pipeline = {
      settings: {
        fields: [
          {
            key: "pacote",
            label: "Pacote",
            type: "select",
            options: [{ value: "ouro", label: "Pacote Ouro" }],
          },
          {

            key: "cidade",
            label: "City",
            type: "searchable_select",
            options: [{ value: "maceio-al", label: "Maceió - AL" }],
          },
          {
            key: "extras",
            label: "Extras",
            type: "multiselect",
            options: [
              { value: "seguro", label: "Seguro viagem" },
              { value: "traslado", label: "Traslado" },
            ],
          },
        ],
      },
    };
    const [purchase] = montarCompras(
      [{ ...gainsNatal, custom_fields: { pacote: "ouro", cidade: "maceio-al", extras: ["seguro", "removida"] }, crm_pipelines: pipeline }],
      ["pacote", "cidade", "extras"],
    );
    expect(purchase!.campos).toEqual([
      { chave: "pacote", rotulo: "Pacote", valor: "Pacote Ouro" },
      { chave: "cidade", rotulo: "City", valor: "Maceió - AL" },

      { chave: "extras", rotulo: "Extras", valor: "Seguro viagem, removida" },
    ]);
  });

  it("legiblevalue treats list, boolean and empty", () => {
    expect(valorLegivel(["A", "B"])).toBe("A, B");
    expect(valorLegivel(true)).toBe("Yes");
    expect(valorLegivel("   ")).toBeNull();
    expect(valorLegivel(null)).toBeNull();
  });

  it("the list offers only the BUSINESS fields, without repeating keys between funnels", () => {
    const keys = camposDoNegocioDosFunis([PIPELINE_TRAVEL, PIPELINE_PACKAGES]).map((c) => c.key);
    expect(keys).toEqual(["destino", "hospedagem"]);
    expect(keys).not.toContain("cpf");
  });
});

describe("the drawn section", () => {
  const purchases = montarCompras([gainsMaceio, inProgress, gainsNatal, lost], ["destino", "hospedagem"]);

  it("shows both purchases with date of purchase, title and value", () => {
    render(<UltimasCompras compras={purchases} />);
    expect(screen.getByTestId("compra-l-natal")).toHaveTextContent("Pacote Natal");
    expect(screen.getByTestId("compra-l-maceio")).toHaveTextContent("Pacote Maceió");

    expect(screen.getByTestId("compra-l-natal").textContent).toContain("01/08/2026");
    expect(screen.getByTestId("compra-l-maceio").textContent).toContain("10/05/2026");
    expect(screen.getByTestId("compra-l-natal").textContent).toContain("R$");

    expect(screen.queryByTestId("compra-l-aberto")).toBeNull();
  });

  it("the fields chosen by the organization appear on the line", () => {
    render(<UltimasCompras compras={purchases} />);
    const row = screen.getByTestId("compra-l-maceio");
    expect(row.textContent).toContain("Destino:");
    expect(row.textContent).toContain("Maceió");
    expect(row.textContent).toContain("Hospedagem:");
    expect(row.textContent).toContain("Hotel Ponta Verde");
  });

  it("the shortcut points to the STABLE ROUTE of the business", () => {
    render(<UltimasCompras compras={purchases} />);
    expect(screen.getByTestId("compra-abrir-l-natal")).toHaveAttribute("href", "/app/leads/l-natal");
    expect(screen.getByTestId("compra-abrir-l-maceio")).toHaveAttribute("href", "/app/leads/l-maceio");
  });

  it("CONTROL: contact without purchase wins does not draw the section", () => {
    render(<UltimasCompras compras={montarCompras([inProgress, lost])} />);
    expect(screen.queryByTestId("ultimas-compras")).toBeNull();
  });

  it("reading that FAILS does not become 'no purchases'", () => {
    render(<UltimasCompras compras={[]} erro onTentarDeNovo={() => {}} />);
    expect(screen.getByTestId("ultimas-compras").textContent).toMatch(/I couldn't read the purchases/);
  });
});

const CONTACT_ID = "c0000000-0000-4000-8000-000000000001";

const SUMMARY = { leads: [], orders: [], activities: [], demandas: [] };

const get = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiClient: { get: (...a: unknown[]) => get(...a), post: vi.fn(), patch: vi.fn() },
}));
vi.mock("@/hooks/pipelines/useDefaultPipeline", () => ({
  useDefaultPipeline: () => ({ data: null, isError: false }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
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
        id: "c0000000-0000-4000-8000-000000000001",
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

function withProvider(node: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{node}</QueryClientProvider>);
}

beforeEach(() => {
  get.mockReset();
  get.mockImplementation((url: string) => {
    if (String(url).includes("/compras")) {
      return Promise.resolve({ data: { compras: montarCompras([gainsMaceio, gainsNatal], ["destino"]) } });
    }
    return Promise.resolve({ data: SUMMARY });
  });
});

describe("Inbox panel", () => {
  it("Create a section with the contact's purchases", async () => {
    withProvider(<CRMSidePanel conversation={conversation} />);
    await waitFor(() => expect(screen.getByTestId("ultimas-compras")).toBeTruthy());
    expect(screen.getByTestId("compra-l-maceio")).toHaveTextContent("Pacote Maceió");
    expect(screen.getByTestId("compra-abrir-l-natal")).toHaveAttribute("href", "/app/leads/l-natal");
  });

  it("CONTROL: without a won purchase, the section does not appear", async () => {
    get.mockImplementation((url: string) => {
      if (String(url).includes("/compras")) return Promise.resolve({ data: { compras: [] } });
      return Promise.resolve({ data: SUMMARY });
    });
    withProvider(<CRMSidePanel conversation={conversation} />);
    await waitFor(() => expect(screen.getByTestId("inbox-campos-lead")).toBeTruthy());
    expect(screen.queryByTestId("ultimas-compras")).toBeNull();
  });
});

describe("contact sheet", () => {
  it("mounts the same section in the Overview", async () => {
    const { ContactDetailClient } = await import("@/app/app/contacts/[id]/_client");
    withProvider(<ContactDetailClient contactId={CONTACT_ID} />);
    await waitFor(() => expect(screen.getByTestId("ultimas-compras")).toBeTruthy());
    expect(screen.getByTestId("compra-l-maceio")).toHaveTextContent("Pacote Maceió");
    expect(screen.getByTestId("compra-abrir-l-maceio")).toHaveAttribute("href", "/app/leads/l-maceio");
  });
});
