import { apiClient } from "@/lib/api/client";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { AppointmentTypesClient, type AppointmentTypeRow } from "./_client";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("@/lib/api/client", () => ({
  apiClient: { post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

const TIPO: AppointmentTypeRow = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Retirada de pedido",
  slug: "retirada-de-pedido",
  description: null,
  category: "outro",
  duration_minutes: 30,
  location_kind: "presencial",
  location_details: null,
  default_owner_user_id: null,
  requires_confirmation: false,
  is_active: true,
  reminder_enabled: false,
  reminder_minutes_before: 60,
  reminder_extra_offsets_minutes: [],
  reminder_body: null,
  reminder_bodies: null,
  default_price_cents: null,
};

function montar(props: Partial<React.ComponentProps<typeof AppointmentTypesClient>> = {}) {
  // Um filho desta tela (o cartão do Google) consulta por react-query; sem o
  // provider o render morre antes de chegar à lista, que é o que se mede aqui.
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
    <AppointmentTypesClient
      tiposIniciais={[]}
      pessoas={[]}
      podeEditar
      usuarioAtualId="22222222-2222-4222-8222-222222222222"
      podeConfigurarGoogle={false}
      clientePelaAgendaLigado={false}
      podeLigarClientePelaAgenda={false}
      colegasPodemMexerNaAgendaLigado={false}
      podeMudarAgendaDosColegas={false}
      meetAbertoLigado={false}
      podeMudarMeetAberto={false}
      {...props}
    />
    </QueryClientProvider>,
  );
}

describe("the type list's three states", () => {
  it("a GENUINELY empty list invites creating the first type", () => {
    montar();

    expect(screen.getByTestId("sem-tipos")).toBeTruthy();
    expect(screen.queryByTestId("erro-ao-ler-tipos")).toBeNull();
  });

  it("EXISTING_TYPE_VISIBLE_IN_SETTINGS: registered type appears", () => {
    montar({ tiposIniciais: [TIPO] });

    expect(screen.getByText("Retirada de pedido")).toBeTruthy();
    expect(screen.queryByTestId("sem-tipos")).toBeNull();
    expect(screen.queryByTestId("erro-ao-ler-tipos")).toBeNull();
  });

  it("a read failure is NEVER rendered as 'não existe nada'", () => {
    montar({
      erroDeLeitura: 'column calendar_event_types.reminder_extra_offsets_minutes does not exist',
    });

    const erro = screen.getByTestId("erro-ao-ler-tipos");
    expect(erro).toBeTruthy();
    expect(erro.getAttribute("role")).toBe("alert");
    // A frase que convidava a criar não pode aparecer junto: seguir o convite
    // levaria ao erro de duplicidade que ninguém consegue explicar.
    expect(screen.queryByTestId("sem-tipos")).toBeNull();
    // A mensagem técnica fica visível para quem for consertar a instalação.
    expect(erro.textContent).toContain("reminder_extra_offsets_minutes");
  });

  it("the page forwards the read error instead of discarding it", () => {
    // Sem comentários: uma linha comentada não pode contar como ponte presente.
    const fonte = readFileSync(join(__dirname, "page.tsx"), "utf8").replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "");

    // O defeito original: `const [{ data: tipos }] = await Promise.all(...)`.
    expect(fonte).toMatch(/\[\s*\{[^}]*\berror:\s*erroTipos\b[^}]*\}/);
    expect(fonte).toMatch(/erroDeLeitura=\{\s*erroTipos\b/);
  });
});


describe("reminder channel through the screen", () => {
  it("explicit selection reaches PATCH and the text explains the priority", async () => {
    vi.mocked(apiClient.patch).mockResolvedValue({ data: { id: TIPO.id } } as never);
    montar({ tiposIniciais: [{ ...TIPO, reminder_enabled: true }], canais: [{ id: "clinica", nome: "Clínica · 2218" }, { id: "cursos", nome: "Cursos · 9274" }] });
    fireEvent.click(screen.getByTestId(`editar-${TIPO.id}`));
    const seletor = screen.getByTestId(`editar-lembrete-canal-${TIPO.id}`) as HTMLSelectElement;
    expect(seletor.value).toBe("");
    fireEvent.change(seletor, { target: { value: "clinica" } });
    expect(screen.getByText(/vale para todas as reservas deste tipo/)).toBeTruthy();
    fireEvent.submit(screen.getByTestId(`form-editar-${TIPO.id}`));
    await waitFor(() => expect(apiClient.patch).toHaveBeenCalledWith("/api/v1/agenda/tipos", expect.objectContaining({ reminder_channel_session_id: "clinica" })));
  });
  it("a read failure preserves the saved channel without reverting to automatic", () => {
    montar({ tiposIniciais: [{ ...TIPO, reminder_enabled: true, reminder_channel_session_id: "clinica" }], erroCanais: "falha" });
    fireEvent.click(screen.getByTestId(`editar-${TIPO.id}`));
    const seletor = screen.getByTestId(`editar-lembrete-canal-${TIPO.id}`) as HTMLSelectElement;
    expect(seletor.value).toBe("clinica"); expect(seletor.disabled).toBe(true);
    const dados = new FormData(screen.getByTestId(`form-editar-${TIPO.id}`) as HTMLFormElement);
    expect(dados.has("reminder_channel_session_id")).toBe(false);
    expect(screen.getByText(/A escolha guardada será preservada/)).toBeTruthy();
  });
});

describe("out-of-window reminder template through the screen", () => {
  const MODELOS = [{ id: "modelo-a", nome: "lembrete_da_consulta (pt_BR) · Clínica" }];

  it("the selection reaches PATCH, and choosing none sends null", async () => {
    vi.mocked(apiClient.patch).mockClear();
    vi.mocked(apiClient.patch).mockResolvedValue({ data: { id: TIPO.id } } as never);
    montar({ tiposIniciais: [{ ...TIPO, reminder_enabled: true }], modelos: MODELOS });
    fireEvent.click(screen.getByTestId(`editar-${TIPO.id}`));
    const seletor = screen.getByTestId(`editar-lembrete-modelo-${TIPO.id}`) as HTMLSelectElement;
    expect(seletor.value).toBe("");
    fireEvent.change(seletor, { target: { value: "modelo-a" } });
    expect(screen.getByText(/as variáveis recebem, nesta ordem/)).toBeTruthy();
    fireEvent.submit(screen.getByTestId(`form-editar-${TIPO.id}`));
    await waitFor(() =>
      expect(apiClient.patch).toHaveBeenCalledWith(
        "/api/v1/agenda/tipos",
        expect.objectContaining({ reminder_meta_template_id: "modelo-a" }),
      ),
    );
  });

  it("a saved template missing from the list appears as unavailable rather than disappearing", () => {
    montar({ tiposIniciais: [{ ...TIPO, reminder_enabled: true, reminder_meta_template_id: "apagado" }], modelos: MODELOS });
    fireEvent.click(screen.getByTestId(`editar-${TIPO.id}`));
    const seletor = screen.getByTestId(`editar-lembrete-modelo-${TIPO.id}`) as HTMLSelectElement;
    expect(seletor.value).toBe("apagado");
    expect(screen.getByText("Configured template unavailable — choose another")).toBeTruthy();
  });

  it("a read failure preserves the saved template", () => {
    montar({
      tiposIniciais: [{ ...TIPO, reminder_enabled: true, reminder_meta_template_id: "modelo-a" }],
      erroModelos: "falha",
    });
    fireEvent.click(screen.getByTestId(`editar-${TIPO.id}`));
    const seletor = screen.getByTestId(`editar-lembrete-modelo-${TIPO.id}`) as HTMLSelectElement;
    expect(seletor.value).toBe("modelo-a");
    expect(seletor.disabled).toBe(true);
    const dados = new FormData(screen.getByTestId(`form-editar-${TIPO.id}`) as HTMLFormElement);
    expect(dados.has("reminder_meta_template_id")).toBe(false);
    expect(screen.getByText(/Não foi possível carregar os modelos aprovados/)).toBeTruthy();
  });

  it("without a suitable template, the selector stays on screen and says where to create one", () => {
    montar({ tiposIniciais: [{ ...TIPO, reminder_enabled: true }] });
    fireEvent.click(screen.getByTestId(`editar-${TIPO.id}`));
    expect(screen.getByTestId(`editar-lembrete-modelo-${TIPO.id}`)).toBeTruthy();
    expect(screen.getByText(/Crie um em Conexões → Modelos/)).toBeTruthy();
  });

  it("the page forwards the template read failure, not just the list", () => {
    const fonte = readFileSync(join(__dirname, "page.tsx"), "utf8").replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "");
    expect(fonte).toMatch(/\{\s*data:\s*modelos,\s*error:\s*erroModelos\s*\}/);
    expect(fonte).toMatch(/erroModelos=\{\s*erroModelos\b/);
  });
});
