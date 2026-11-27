import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { ActionForm } from "./ActionForm";

const WITH_VARIABLES = "11111111-1111-4111-8111-111111111111";
const WITHOUT_VARIABLES = "22222222-2222-4222-8222-222222222222";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/hooks/inbox/useMessageTemplates", () => ({
  // Without a group (#3245): the toolbar and slash menu are the pre-group versions.
  useGruposDeRespostas: () => ({ data: [] }),
  useMessageTemplates: () => ({ data: [], isLoading: false, isError: false }),
}));
  // One DEAL field and one CONTACT field (#2791): sending reads only
  // `crm_leads.custom_fields`, so the selector can offer only the first.
vi.mock("@/hooks/webhooks/useWebhookSources", () => ({
  usePipelines: () => ({
    data: {
      data: [
        {
          id: "ffffffff-0000-4000-8000-00000000000f",
          settings: {
            fields: [
              { key: "modelo_cafeteira", label: "Model", type: "text" },
              { key: "cidade", label: "City", type: "text", escopo: "contato" },
            ],
          },
        },
      ],
    },
  }),
}));

beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
  proto.scrollIntoView ??= () => undefined;
});
vi.mock("@/hooks/followup/useModelosAprovadosDoFluxo", () => ({
  useModelosAprovadosDoFluxo: () => ({
    isLoading: false,
    isError: false,
    data: [
      {
        id: WITH_VARIABLES,
        name: "confirmacao_pedido",
        language: "es",
        texto: "Olá {{1}}! Recebemos seu pedido: {{2}}",
        variaveis: [
          {
            chave: "1",
            marcador: "{{1}}",
            antes: "Olá ",
            depois: "! Recebemos",
            noCabecalho: false,
          },
          { chave: "2", marcador: "{{2}}", antes: "seu pedido: ", depois: "", noCabecalho: false },
        ],
      },
      {
        id: WITHOUT_VARIABLES,
        name: "lembrete",
        language: "es",
        texto: "Ainda tem interesse?",
        variaveis: [],
      },
    ],
  }),
}));

function renderForm(config: Parameters<typeof ActionForm>[0]["config"]) {
  const onChange = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ActionForm config={config} onChange={onChange} />
    </QueryClientProvider>,
  );
  return onChange;
}

describe("template step with variables", () => {
  it("⭐ shows one source per variable, and the change reaches the graph with the full map", () => {
    const onChange = renderForm({
      mode: "template",
      template_id: WITH_VARIABLES,
      template_values: {
        "1": { kind: "contact_first_name" },
        "2": { kind: "lead_custom", key: "produto" },
      },
    });

    expect(screen.getByText("Where each variable comes from")).toBeInTheDocument();
    expect(screen.getAllByText("{{1}}").length).toBeGreaterThan(0);
    expect(screen.getAllByText("{{2}}").length).toBeGreaterThan(0);

  // `producto` is not a declared pipeline field: the UI shows the raw key.
    const key = screen.getByLabelText("Deal field key");
    expect(key).toHaveValue("produto");
    fireEvent.change(key, { target: { value: "produto_nome" } });

    expect(onChange).toHaveBeenLastCalledWith({
      mode: "template",
      template_id: WITH_VARIABLES,
      template_values: {
        "1": { kind: "contact_first_name" },
        "2": { kind: "lead_custom", key: "produto_nome" },
      },
    });
  });

  it("a template without variables does not show the map", () => {
    renderForm({ mode: "template", template_id: WITHOUT_VARIABLES });
    expect(screen.queryByText("Where each variable comes from")).toBeNull();
  });

  it("⭐ the selector offers deal fields only, never contact fields", async () => {
    renderForm({
      mode: "template",
      template_id: WITH_VARIABLES,
      template_values: { "1": { kind: "contact_first_name" } },
    });

    fireEvent.click(screen.getByRole("combobox", { name: /\{\{2\}\}/ }));
    const list = await screen.findByRole("listbox");
    const options = within(list)
      .getAllByRole("option")
      .map((o) => o.textContent ?? "");

    expect(options).toContain("Modelo (modelo_cafeteira)");
    expect(options.some((o) => o.includes("cidade"))).toBe(false);
  });
});
