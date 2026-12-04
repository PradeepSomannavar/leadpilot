import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
  proto.scrollIntoView ??= () => undefined;
});

const h = vi.hoisted(() => ({ criar: vi.fn(), atualizar: vi.fn() }));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), del: vi.fn() },
}));
vi.mock("@/hooks/webhooks/useAutomationRules", () => ({
  useCreateAutomationRule: () => ({ isPending: false, mutateAsync: h.criar }),
  useUpdateAutomationRule: () => ({ isPending: false, mutateAsync: h.atualizar }),
}));
vi.mock("@/hooks/webhooks/useWebhookSources", () => ({
  useWebhookSources: () => ({ data: { data: [] } }),
  usePipelines: () => ({
    data: {
      data: [
        { id: "funil-1", name: "Sales pipeline", is_default: true, settings: null },
        { id: "funil-2", name: "Pós-venda", is_default: false, settings: null },
      ],
    },
  }),


  usePipelineStages: (pipelineId: string | null) => ({
    data: pipelineId
      ? {
          data: {
            stages:
              pipelineId === "funil-2"
                ? [{ id: "etapa-20", name: "Onboarding" }]
                : [
                    { id: "etapa-2", name: "Proposal" },
                    { id: "etapa-9", name: "Fechamento" },
                  ],
          },
        }
      : undefined,
  }),
}));

import { RuleEditor } from "@/app/app/webhooks/_components/RuleEditor";
import type { AutomationRuleRow } from "@/hooks/webhooks/useAutomationRules";

const RULE_OF_STAGE: AutomationRuleRow = {
  id: "regra-1",
  organization_id: "org-1",
  name: "Card parado há 45 dias",
  trigger_event: "lead.stage_stale",
  conditions: [],
  actions: [{ type: "add_tag", config: { tags: ["parado"] } }],
  trigger_config: {
    dias: 45,
    pipeline_id: "funil-1",
    stage_id: "etapa-2",
    proteger_pela_agenda: false,
  },
  is_active: true,
  last_run_at: null,
  run_count: 0,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  last_change_actor_kind: null,
  last_change_at: null,
};

function build(rule: AutomationRuleRow) {
  const customer = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={customer}>
      <RuleEditor open onOpenChange={vi.fn()} rule={rule} />
    </QueryClientProvider>,
  );
}

async function save() {
  fireEvent.click(await screen.findByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(h.atualizar).toHaveBeenCalledTimes(1));
  return h.atualizar.mock.calls[0]![0] as { id: string; trigger_config: Record<string, unknown> };
}


async function chooseInSelect(label: string, option: string) {
  fireEvent.click(screen.getByRole("combobox", { name: label }));
  fireEvent.click(await screen.findByRole("option", { name: option }));
}

beforeEach(() => {
  h.criar.mockReset();
  h.atualizar.mockReset();
});

describe("saving the stopped step rule does not lose the filter", () => {
  it("⭐ opening and saving without changing anything preserves `pipeline_id` and `stage_id`", async () => {
    build(RULE_OF_STAGE);

    const payload = await save();

    expect(payload.id).toBe("regra-1");
    expect(
      payload.trigger_config.pipeline_id,
      "o funil sumiu no salvar: a regra passa a valer para todos os funis, em silêncio",
    ).toBe("funil-1");
    expect(
      payload.trigger_config.stage_id,
      "a etapa sumiu no salvar: a regra passa a valer para todo card parado",
    ).toBe("etapa-2");
    expect(payload.trigger_config.dias).toBe(45);
  });

  it("what the screen edits continues to send (vacuity pair)", async () => {


    build(RULE_OF_STAGE);
    fireEvent.change(screen.getByLabelText("After N days"), { target: { value: "30" } });

    const payload = await save();

    expect(payload.trigger_config.dias, "a tela não conseguiu mudar o N").toBe(30);
    expect(payload.trigger_config.pipeline_id).toBe("funil-1");
    expect(payload.trigger_config.stage_id).toBe("etapa-2");
  });
});

describe("the screen draws the funnel and time trigger step", () => {
  const WITHOUT_FILTER: AutomationRuleRow = {
    ...RULE_OF_STAGE,

    trigger_config: { dias: 7, pipeline_id: null, stage_id: null, proteger_pela_agenda: false },
  };

  it("⭐ choosing funnel and stage on the screen records both in trigger_config", async () => {
    build(WITHOUT_FILTER);

    await chooseInSelect("Pipeline", "Sales pipeline");
    await chooseInSelect("Stage", "Proposal");

    const payload = await save();

    expect(payload.trigger_config.pipeline_id, "o funil escolhido na tela não foi salvo").toBe("funil-1");
    expect(payload.trigger_config.stage_id, "a etapa escolhida na tela não foi salva").toBe("etapa-2");
    expect(payload.trigger_config.dias).toBe(7);
  });

  it("⭐ silence wins the funnel and does NOT win a stage (the key is not even sent)", async () => {


    const RULE_SILENCE: AutomationRuleRow = {
      ...RULE_OF_STAGE,
      trigger_event: "lead.silent_for",
      trigger_config: { dias: 7, direcao: "da_equipe", pipeline_id: null, proteger_pela_agenda: false },
    };
    build(RULE_SILENCE);

    await chooseInSelect("Pipeline", "Sales pipeline");

    const payload = await save();

    expect(payload.trigger_config.pipeline_id).toBe("funil-1");
    expect("stage_id" in payload.trigger_config, "o silêncio não tem etapa a configurar").toBe(false);
  });

  it("opening a rule with a filter SHOWS the recorded filter (does not invent or hide it)", async () => {
    build(RULE_OF_STAGE);

    expect(screen.getByRole("combobox", { name: "Pipeline" })).toHaveTextContent("Sales pipeline");
    expect(screen.getByRole("combobox", { name: "Stage" })).toHaveTextContent("Proposal");
  });

  it("⭐ 'All hoppers' clears clipping: hopper and stage return to `null`", async () => {
    build(RULE_OF_STAGE);

    await chooseInSelect("Pipeline", "All pipelines");

    const payload = await save();

    expect(payload.trigger_config.pipeline_id, "limpar o funil não voltou para `null`").toBeNull();
    expect(payload.trigger_config.stage_id, "a etapa devia ser zerada junto com o funil").toBeNull();
  });

  it("⭐ switching funnels only lists the stages of the new funnel", async () => {


    build(RULE_OF_STAGE);

    await chooseInSelect("Pipeline", "Pós-venda");
    fireEvent.click(screen.getByRole("combobox", { name: "Stage" }));
    expect(await screen.findByRole("option", { name: "Onboarding" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Proposal" }), "listou etapa de outro funil").toBeNull();
    fireEvent.click(screen.getByRole("option", { name: "Onboarding" }));

    const payload = await save();

    expect(payload.trigger_config.pipeline_id).toBe("funil-2");
    expect(payload.trigger_config.stage_id).toBe("etapa-20");
  });

  it("changing funnels without choosing a step records the step as `null`, never the one from the previous funnel", async () => {
    build(RULE_OF_STAGE);

    await chooseInSelect("Pipeline", "Pós-venda");

    const payload = await save();

    expect(payload.trigger_config.pipeline_id).toBe("funil-2");
    expect(payload.trigger_config.stage_id, "a etapa do funil anterior sobreviveu à troca").toBeNull();
  });

  it("'Any step' with the funnel maintained records the funnel and resets the step", async () => {

    build(RULE_OF_STAGE);

    await chooseInSelect("Stage", "Any stage");

    const payload = await save();

    expect(payload.trigger_config.pipeline_id).toBe("funil-1");
    expect(payload.trigger_config.stage_id).toBeNull();
  });
});

describe("the new contact drawer records the limit of once per contact", () => {
  const BOX = "Run at most once per contact";
  const RULE_CONTACT_NEW: AutomationRuleRow = {
    ...RULE_OF_STAGE,
    name: "Boas-vindas ao contato novo",
    trigger_event: "lead.created",
    trigger_config: { webhook_source_id: null, uma_vez_por_contato: false },
  };

  it("⭐ turning on screen records `true`", async () => {
    build(RULE_CONTACT_NEW);

    fireEvent.click(screen.getByRole("checkbox", { name: BOX }));

    const payload = await save();
    expect(payload.trigger_config.uma_vez_por_contato, "ligar na tela não foi gravado").toBe(true);
  });

  it("⭐ opening a linked rule shows the box checked and saving without touching keeps the `true`", async () => {
    build({
      ...RULE_CONTACT_NEW,
      trigger_config: { webhook_source_id: null, uma_vez_por_contato: true },
    });

    expect(screen.getByRole("checkbox", { name: BOX })).toBeChecked();

    const payload = await save();
    expect(payload.trigger_config.uma_vez_por_contato).toBe(true);
  });

  it("⭐ turn off saves `false` — merge does not keep `true` saved", async () => {
    build({
      ...RULE_CONTACT_NEW,
      trigger_config: { webhook_source_id: null, uma_vez_por_contato: true },
    });

    fireEvent.click(screen.getByRole("checkbox", { name: BOX }));

    const payload = await save();
    expect(payload.trigger_config.uma_vez_por_contato, "não deu para DESLIGAR a opção").toBe(false);
  });

  it("in a trigger that is not the new contact, the box is not even designed", async () => {
    build(RULE_OF_STAGE);
    expect(screen.queryByRole("checkbox", { name: BOX })).toBeNull();
  });
});
