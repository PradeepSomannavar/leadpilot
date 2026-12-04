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
  usePipelines: () => ({ data: { data: [{ id: "funil-1", name: "Sales pipeline", is_default: true, settings: null }] } }),
  usePipelineStages: () => ({ data: undefined }),
}));


vi.mock("@/hooks/channels/useChannelSessions", () => ({
  channelLabel: (c: { display_name?: string | null; waha_session_name?: string | null }) =>
    c.display_name || c.waha_session_name || "Unnamed number",
  useChannelSessions: () => ({
    data: [
      {
        id: "3f1c9d2e-1111-4a11-8b11-111111111111",
        waha_session_name: "recepcao",
        display_name: "Recepção",
        phone_number: null,
        status: "WORKING",
      },
    ],
  }),
}));
vi.mock("@/hooks/pipelines/useDefaultPipeline", () => ({
  useDefaultPipeline: () => ({ data: { pipeline: { settings: null }, stages: [] } }),
}));
vi.mock("@/hooks/ai/useAgents", () => ({
  useAgentsList: () => ({ data: [{ id: "4a2d8e3f-2222-4b22-9c22-222222222222", name: "Ana", published_version_id: "v1" }] }),
}));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({
  useAssignableMembers: () => ({ data: [], isLoading: false }),
}));

import { RuleEditor } from "@/app/app/webhooks/_components/RuleEditor";
import type { AutomationRuleRow } from "@/hooks/webhooks/useAutomationRules";


const LABEL_OF_GROUP = "When the contact has an appointment booked";
const NOTICE = "Delay and send after the appointment";
const SEND = "Send anyway";
const NOT_SEND = "Don't send";

const RULE_OF_POST: AutomationRuleRow = {
  id: "regra-1",
  organization_id: "org-1",
  name: "Cuidados depois do atendimento",
  trigger_event: "appointment.completed",
  conditions: [],
  actions: [
    {
      type: "send_whatsapp_message",
      config: { channel_session_id: "3f1c9d2e-1111-4a11-8b11-111111111111", template: "Oi {{nome}}, cuide-se bem." },
    },
  ],
  trigger_config: {},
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

type Payload = {
  id: string;
  actions: Array<{ type: string; config: Record<string, unknown> }>;
};

async function save(): Promise<Payload> {
  fireEvent.click(await screen.findByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(h.atualizar).toHaveBeenCalledTimes(1));
  return h.atualizar.mock.calls[0]![0] as Payload;
}

function choose(option: string) {
  fireEvent.click(screen.getByRole("radio", { name: new RegExp(option) }));
}

beforeEach(() => {
  h.criar.mockReset();
  h.atualizar.mockReset();
});

describe("the sending step offers the choice of the agenda", () => {
  it("⭐ the form has a group with THREE options", () => {
    build(RULE_OF_POST);

    expect(
      screen.getByRole("radiogroup", { name: LABEL_OF_GROUP }),
      "o passo de WhatsApp não oferece a escolha da agenda: o operador continua sem poder dizer o que fazer com quem tem horário marcado",
    ).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: new RegExp(NOTICE) })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: new RegExp(SEND) })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: new RegExp(NOT_SEND) })).toBeInTheDocument();
  });

  it("⭐ choosing `nao_enviar` saves exactly that value and keeps the rest of the config", async () => {
    build(RULE_OF_POST);

    choose(NOT_SEND);
    const payload = await save();

    expect(
      payload.actions[0]!.config,
      "a escolha do operador não chegou no config do passo — ou levou junto o número/o texto da mensagem",
    ).toEqual({
      channel_session_id: "3f1c9d2e-1111-4a11-8b11-111111111111",
      template: "Oi {{nome}}, cuide-se bem.",
      quando_ha_compromisso: "nao_enviar",
    });
  });

  it("⭐ choosing `enviar` writes exactly that value, keeping the rest of the config", async () => {
    build(RULE_OF_POST);

    choose(SEND);
    const payload = await save();

    expect(payload.actions[0]!.config).toEqual({
      channel_session_id: "3f1c9d2e-1111-4a11-8b11-111111111111",
      template: "Oi {{nome}}, cuide-se bem.",
      quando_ha_compromisso: "enviar",
    });
  });

  it("⭐ returning to `adiar` does not leave the key in the config (the default is its absence)", async () => {
    build(RULE_OF_POST);

    choose(NOT_SEND);
    choose(NOTICE);
    const payload = await save();

    const config = payload.actions[0]!.config;
    expect(
      "quando_ha_compromisso" in config,
      "voltar para o padrão deixou a chave gravada — o padrão declarado é a AUSÊNCIA dela",
    ).toBe(false);
    expect(config).toEqual({
      channel_session_id: "3f1c9d2e-1111-4a11-8b11-111111111111",
      template: "Oi {{nome}}, cuide-se bem.",
    });
  });
});

describe("the rule that you never configured opens as `adiar`", () => {
  it("⭐ rule without key shows `adiar` selected", () => {
    build(RULE_OF_POST);

    expect(
      screen.getByRole("radio", { name: new RegExp(NOTICE) }),
      "a regra legada abriu com outra opção marcada — quem nunca configurou tem que ver o comportamento que já tem",
    ).toBeChecked();
    expect(screen.getByRole("radio", { name: new RegExp(SEND) })).not.toBeChecked();
    expect(screen.getByRole("radio", { name: new RegExp(NOT_SEND) })).not.toBeChecked();
  });

  it("⭐ open and save without changing the choice DO NOT invent the key", async () => {
    build(RULE_OF_POST);

    const payload = await save();

    expect(
      "quando_ha_compromisso" in payload.actions[0]!.config,
      "salvar sem escolher gravou uma escolha que ninguém fez",
    ).toBe(false);
    expect(payload.actions[0]!.config).toEqual({
      channel_session_id: "3f1c9d2e-1111-4a11-8b11-111111111111",
      template: "Oi {{nome}}, cuide-se bem.",
    });
  });

  it("rule that ALREADY has the choice opens with it marked (does not return to default)", () => {
    build({
      ...RULE_OF_POST,
      actions: [
        {
          type: "send_whatsapp_message",
          config: {
            channel_session_id: "3f1c9d2e-1111-4a11-8b11-111111111111",
            template: "Oi {{nome}}, cuide-se bem.",
            quando_ha_compromisso: "nao_enviar",
          },
        },
      ],
    });

    expect(screen.getByRole("radio", { name: new RegExp(NOT_SEND) })).toBeChecked();
    expect(screen.getByRole("radio", { name: new RegExp(NOTICE) })).not.toBeChecked();
  });
});

describe("the choice also applies to the message written by the AI", () => {
  const RULE_OF_IA: AutomationRuleRow = {
    ...RULE_OF_POST,
    name: "Boas-vindas escritas pela IA",
    trigger_event: "lead.created",
    actions: [
      {
        type: "send_ai_message",
        config: { agent_id: "4a2d8e3f-2222-4b22-9c22-222222222222", channel_session_id: "3f1c9d2e-1111-4a11-8b11-111111111111", instruction: "Cumprimente." },
      },
    ],
    trigger_config: { webhook_source_id: null, uma_vez_por_contato: false },
  };

  it("⭐ the AI step has the same group and saves it in its config", async () => {
    build(RULE_OF_IA);

    expect(screen.getByRole("radiogroup", { name: LABEL_OF_GROUP })).toBeInTheDocument();
    choose(SEND);
    const payload = await save();

    expect(payload.actions[0]!.config).toEqual({
      agent_id: "4a2d8e3f-2222-4b22-9c22-222222222222",
      channel_session_id: "3f1c9d2e-1111-4a11-8b11-111111111111",
      instruction: "Cumprimente.",
      quando_ha_compromisso: "enviar",
    });
  });
});
