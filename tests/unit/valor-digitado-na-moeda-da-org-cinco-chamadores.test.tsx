import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render as renderRTL, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";


const session = vi.hoisted(() => ({ moeda: "USD" as string }));

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({
  useLanguageTag: () => "pt-BR",
  useDateLocale: () => "pt-BR",
}));

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrgCurrency: () => session.moeda,
  useActiveOrg: () => null,
  useAuth: () => ({ activeOrg: null }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));


vi.mock("@/components/calendar/AgendasConectadas", () => ({ ConnectedCalendars: () => null }));
vi.mock("@/components/calendar/PrazosDePresenca", () => ({ AttendanceConfirmationTiming: () => null }));
vi.mock("@/components/calendar/ClientePelaAgenda", () => ({ CustomerFromAppointment: () => null }));
vi.mock("@/components/calendar/DiasBloqueados", () => ({ BlockedDays: () => null }));

const api = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));
vi.mock("@/lib/api/client", () => ({ apiClient: api }));

import { OrderTickets } from "@/app/app/comandas/_client";
import { LedgerEntryList } from "@/app/app/faturamento/_lancamentos";
import { Installments } from "@/app/app/honorarios/_parcelas";
import { Recurrences } from "@/app/app/settings/tenant/financeiro/_recorrencias";
import {
  AppointmentTypesClient,
  type AppointmentTypeRow,
} from "@/app/app/settings/tenant/agenda/_client";

const COMMANDS_ID = "comanda-1";
const COMMANDS = {
  id: COMMANDS_ID,
  number: 1,
  status: "open" as const,
  contact_id: null,
  discount_cents: 0,
  total_cents: 0,

  currency: "USD",
  notes: null,
  finalized_at: null,
  reversed_at: null,
  sale_items: [],
};

const TYPE_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const TYPE: AppointmentTypeRow = {
  id: TYPE_ID,
  name: "Support",
  slug: "atendimento",
  description: null,
  category: "consulta",
  duration_minutes: 60,
  location_kind: "in_person",
  location_details: null,
  default_owner_user_id: "user-1",
  requires_confirmation: false,
  is_active: true,
  default_price_cents: null,
  reminder_enabled: false,
  reminder_minutes_before: 1440,
  reminder_extra_offsets_minutes: null,
  reminder_body: null,
  reminder_bodies: null,
};

function renderScreen(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return renderRTL(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  session.moeda = "USD";
  api.get.mockReset();
  api.post.mockReset();
  api.patch.mockReset();
  api.delete.mockReset();
  api.post.mockResolvedValue({ data: {} });
  api.patch.mockResolvedValue({ data: {} });
  api.get.mockResolvedValue({ data: [] });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("commands — the item's price is read in the currency of the open command (#3367)", () => {
  it("⭐ dollar: `1,300` includes the item with one thousand and three hundred, not 1.30", async () => {
    api.get.mockImplementation(async (url: string) => {
      if (url === "/api/v1/financeiro/comandas") return { data: [COMMANDS] };
      if (url === `/api/v1/financeiro/comandas/${COMMANDS_ID}`) return { data: COMMANDS };
      return { data: [] };
    });
    const user = userEvent.setup();
    renderScreen(<OrderTickets podeLancar podeEstornar moedaDaOrg="USD" />);

    await user.click(await screen.findByTestId(`comanda-${COMMANDS.number}`));
    await user.type(await screen.findByTestId("item-descricao"), "Corte");
    await user.type(screen.getByTestId("item-valor"), "1,300");
    await user.click(screen.getByTestId("incluir-item"));

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith(
        `/api/v1/financeiro/comandas/${COMMANDS_ID}/itens`,
        expect.objectContaining({ unit_price_cents: 130000 }),
      ),
    );
  });
});

describe("invoicing — the single entry is read in the organization's currency (#3367)", () => {
  const build = (moeda: string) => {
    const onCreate = vi.fn();
    renderRTL(
      <LedgerEntryList
        lancamentos={[]}
        contas={[{ id: "conta-1", name: "Cash" }]}
        moeda={moeda}
        podeLancar
        onCriar={onCreate}
        onPagar={vi.fn()}
        onRemover={vi.fn()}
      />,
    );
    return onCreate;
  };

  const launch = async (value: string) => {
    const user = userEvent.setup();
    await user.selectOptions(screen.getByTestId("lancamento-conta"), "conta-1");
    await user.type(screen.getByTestId("lancamento-descricao"), "Rent");
    await user.type(screen.getByTestId("lancamento-valor"), value);
    await user.click(screen.getByTestId("incluir-lancamento"));
  };

  it("⭐ dollar: `1,300` records 130000, not 130", async () => {
    const onCreate = build("USD");
    await launch("1,300");
    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ amount_cents: 130000 }));
  });

  it("in real nothing changes: `1,30` remains one thirty", async () => {


    const onCreate = build("BRL");
    await launch("1,30");
    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ amount_cents: 130 }));
  });
});

describe("fees — the installment is read in the organization's currency (#3367)", () => {
  it("⭐ dollar: `1,300` creates the installment with one thousand and three hundred", async () => {
    api.get.mockImplementation(async (url: string) =>
      url.includes("/parcelas") ? { data: [] } : { data: [{ id: "conta-1", name: "Cash" }] },
    );
    const user = userEvent.setup();
    renderScreen(<Installments contratoId="contrato-1" podeGerenciar />);

    await user.type(await screen.findByTestId("parcela-valor"), "1,300");

    fireEvent.change(screen.getByTestId("parcela-vencimento"), {
      target: { value: "2026-02-05" },
    });
    await user.click(screen.getByTestId("criar-parcela"));

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith(
        "/api/v1/honorarios/contratos/contrato-1/parcelas",
        expect.objectContaining({ valor_cents: 130000 }),
      ),
    );
  });
});

describe("schedule — default service price is read in the organization's currency (#3367)", () => {
  it("⭐ dollar: `1,300` writes 130000 in standard type price", async () => {
    const user = userEvent.setup();
    renderScreen(
      <AppointmentTypesClient
        tiposIniciais={[TYPE]}
        pessoas={[{ id: "user-1", papel: "admin", nome: "Secretária" }]}
        podeEditar
        usuarioAtualId="user-1"
        podeConfigurarGoogle={false}
        clientePelaAgendaLigado={false}
        colegasPodemMexerNaAgendaLigado={true}
        podeMudarAgendaDosColegas={false}
        podeLigarClientePelaAgenda={false}
        meetAbertoLigado={false}
        podeMudarMeetAberto={false}
      />,
    );

    await user.click(await screen.findByTestId(`editar-${TYPE_ID}`));
    const price = screen.getByTestId(`editar-preco-${TYPE_ID}`);
    await user.clear(price);
    await user.type(price, "1,300");
    await user.click(screen.getByTestId(`salvar-${TYPE_ID}`));

    await waitFor(() =>
      expect(api.patch).toHaveBeenCalledWith(
        "/api/v1/agenda/tipos",
        expect.objectContaining({ default_price_cents: 130000 }),
      ),
    );
  });
});

describe("recurrences — the whole-month value is read in the organization's currency (#3367)", () => {
  it("⭐ dollar: `1,300` writes 130000 on recurrence", async () => {
    const onCreate = vi.fn();
    const user = userEvent.setup();
    renderRTL(
      <Recurrences
        recorrencias={[]}
        contas={[{ id: "conta-1", name: "Cash" }]}
        podeEditar
        carregando={false}
        onCriar={onCreate}
        onEditar={vi.fn()}
        onInativar={vi.fn()}
      />,
    );

    await user.type(screen.getByLabelText("Entry name"), "Rent");
    await user.selectOptions(screen.getByLabelText("Account"), "conta-1");
    await user.type(screen.getByLabelText("Value"), "1,300");
    await user.click(screen.getByRole("button", { name: "Add" }));

    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({ amount_cents: 130000, day_of_month: 5 }),
    );
  });
});
