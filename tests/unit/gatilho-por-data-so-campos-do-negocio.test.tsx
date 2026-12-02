import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NextRequest } from "next/server";

beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
  proto.scrollIntoView ??= () => undefined;
});

const PIPELINE = "ffffffff-0000-4000-8000-00000000000f";
const ORG = "22222222-2222-4222-8222-222222222222";
const RULE = "33333333-3333-4333-8333-333333333333";

const SETTINGS = {
  fields: [
    { key: "nascimento", label: "Nascimento", type: "date", escopo: "contato" },
    { key: "entrega", label: "Entrega", type: "date", escopo: "negocio" },
    { key: "casamento", label: "Casamento", type: "date" },
  ],
};

const h = vi.hoisted(() => ({
  gravada: null as Record<string, unknown> | null,
  escreveu: false,
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), del: vi.fn() },
}));
vi.mock("@/hooks/webhooks/useAutomationRules", () => ({
  useCreateAutomationRule: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useUpdateAutomationRule: () => ({ isPending: false, mutateAsync: vi.fn() }),
}));
vi.mock("@/hooks/webhooks/useWebhookSources", () => ({
  useWebhookSources: () => ({ data: { data: [] } }),
  usePipelines: () => ({
    data: { data: [{ id: PIPELINE, name: "Ateliê", is_default: true, settings: SETTINGS }] },
  }),
  usePipelineStages: () => ({ data: undefined }),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined), isServiceRoleConfigured: () => true }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/webhooks/secrets", () => ({
  encryptRuleActionSecrets: async (admin: unknown, actions: unknown) => actions,
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/auth/require-role", () => ({
  requireRole: async () => ({
    ok: true,
    user: { id: "11111111-1111-4111-8111-111111111111", idioma: "pt-BR" },
    org: { orgId: ORG, role: "manager" },
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      const row = () =>
        table === "crm_pipelines" ? { settings: SETTINGS } : { id: RULE, ...(h.gravada ?? {}) };
      const chain = {
        select: () => chain,
        eq: () => chain,
        insert: () => {
          h.escreveu = true;
          return chain;
        },
        update: () => {
          h.escreveu = true;
          return chain;
        },
        maybeSingle: async () => ({ data: row(), error: null }),
        single: async () => ({ data: row(), error: null }),
      };
      return chain;
    },
  }),
}));

import { RuleEditor } from "@/app/app/webhooks/_components/RuleEditor";
import { PainelDoGatilho } from "@/app/app/webhooks/automacoes/[id]/_components/PainelDaCaixa";
import { POST } from "@/app/api/v1/automation-rules/route";
import { PATCH } from "@/app/api/v1/automation-rules/[id]/route";
import type { AutomationRuleRow } from "@/hooks/webhooks/useAutomationRules";
import { GATILHO_DE_DATA_DO_FUNIL } from "@/lib/automation/gatilho-de-data-do-funil";
import { MENSAGEM_CAMPO_DE_DATA_DO_CONTATO } from "@/lib/automation/campo-do-gatilho-de-data";

const ACTIONS = [{ type: "add_tag", config: { tags: ["aviso"] } }];

function withCustomer(ui: React.ReactNode) {
  const customer = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={customer}>{ui}</QueryClientProvider>);
}

async function optionsDoCombobox(combobox: HTMLElement): Promise<string[]> {
  fireEvent.click(combobox);
  const list = await screen.findByRole("listbox");
  return within(list)
    .getAllByRole("option")
    .map((o) => o.textContent ?? "");
}

describe("'Date field' selectors do not offer contact field", () => {
  it("⭐ RuleEditor: Delivery and Marriage, never Birth", async () => {
    const rule: AutomationRuleRow = {
      id: RULE,
      organization_id: ORG,
      name: "Avisar a entrega",
      trigger_event: GATILHO_DE_DATA_DO_FUNIL,
      conditions: [],
      actions: ACTIONS,
      trigger_config: { pipeline_id: PIPELINE, campo: "entrega", dias: 3 },
      is_active: false,
      last_run_at: null,
      run_count: 0,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      last_change_actor_kind: null,
      last_change_at: null,
    };
    withCustomer(<RuleEditor open onOpenChange={vi.fn()} rule={rule} />);

    const combobox = (await screen.findAllByRole("combobox")).find((c) =>
      (c.textContent ?? "").includes("Entrega"),
    );
    expect(combobox, "o select do campo de data não apareceu com o campo gravado").toBeDefined();
    const options = await optionsDoCombobox(combobox!);

    expect(options).toEqual(["Entrega", "Casamento"]);
  });

  it("⭐ Designer (PainelDoGatilho): Delivery and Wedding, never Birth", async () => {
    withCustomer(
      <PainelDoGatilho
        dados={{
          kind: "gatilho",
          evento: GATILHO_DE_DATA_DO_FUNIL,
          tela: {
            fonte: null,
            umaVezPorContato: false,
            repetirAposHoras: "",
            data: { pipeline_id: PIPELINE, campo: "", dias: "3" },
            tempo: { dias: "7", direcao: "da_equipe", proteger_pela_agenda: false },
          },
        }}
        onEvento={vi.fn()}
        onTela={vi.fn()}
      />,
    );

    const options = await optionsDoCombobox(screen.getByRole("combobox", { name: "Date field" }));

    expect(options).toEqual(["Entrega", "Casamento"]);
  });
});

describe("the server refuses the trigger by date in a contact field", () => {
  beforeEach(() => {
    h.gravada = null;
    h.escreveu = false;
  });

  function create(field: string) {
    return POST(
      new NextRequest("https://crm.exemplo/api/v1/automation-rules", {
        method: "POST",
        body: JSON.stringify({
          name: "Aniversário",
          trigger_event: GATILHO_DE_DATA_DO_FUNIL,
          conditions: [],
          actions: ACTIONS,
          trigger_config: { pipeline_id: PIPELINE, campo: field, dias: 0 },
        }),
      }),
    );
  }

  function update(body: unknown) {
    return PATCH(
      new NextRequest(`https://crm.exemplo/api/v1/automation-rules/${RULE}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ id: RULE }) },
    );
  }

  it("⭐ POST with contact field: 422 with the phrase readable, nothing recorded", async () => {
    const response = await create("nascimento");
    const body = (await response.json()) as { error: { message: string } };

    expect(response.status).toBe(422);
    expect(body.error.message).toBe(MENSAGEM_CAMPO_DE_DATA_DO_CONTATO);
    expect(h.escreveu).toBe(false);
  });

  it("control: POST with business field (declared or without scope) passes", async () => {
    expect((await create("entrega")).status).toBe(201);
    expect((await create("casamento")).status).toBe(201);
  });

  it("⭐ PATCH: reconnect old rule pointed to the contact is refused", async () => {
    h.gravada = {
      trigger_event: GATILHO_DE_DATA_DO_FUNIL,
      trigger_config: { pipeline_id: PIPELINE, campo: "nascimento", dias: 0 },
      actions: ACTIONS,
    };
    const response = await update({ is_active: true });

    expect(response.status).toBe(422);
    expect(h.escreveu).toBe(false);
  });

  it("⭐ PATCH: changing the field to one of the contact is refused", async () => {
    h.gravada = {
      trigger_event: GATILHO_DE_DATA_DO_FUNIL,
      trigger_config: { pipeline_id: PIPELINE, campo: "entrega", dias: 0 },
      actions: ACTIONS,
    };
    const response = await update({ trigger_config: { pipeline_id: PIPELINE, campo: "nascimento", dias: 0 } });

    expect(response.status).toBe(422);
    expect(h.escreveu).toBe(false);
  });

  it("control: turning off the old rule is not blocked", async () => {
    h.gravada = {
      trigger_event: GATILHO_DE_DATA_DO_FUNIL,
      trigger_config: { pipeline_id: PIPELINE, campo: "nascimento", dias: 0 },
      actions: ACTIONS,
    };
    const response = await update({ is_active: false });

    expect(response.status).toBe(200);
    expect(h.escreveu).toBe(true);
  });
});
