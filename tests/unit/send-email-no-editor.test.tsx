import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), del: vi.fn() },
}));

import { ACTION_LABELS, type ActionType } from "@/app/app/webhooks/_components/labels";
import { apiClient } from "@/lib/api/client";
import { createAutomationRuleSchema, updateAutomationRuleSchema } from "@/lib/schemas/webhooks";
import {
  ActionConfigForm,
  defaultActionConfig,
  type ActionItem,
} from "@/app/app/webhooks/_components/ActionConfigForm";

afterEach(() => cleanup());
afterAll(() => vi.restoreAllMocks());



beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
  proto.scrollIntoView ??= () => undefined;
});

function build(action: ActionItem, onChange = vi.fn()) {
  const customer = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  function Pai({ inicial: initial }: { inicial: ActionItem }) {
    const [current, setCurrent] = React.useState(initial);
    return (
      <QueryClientProvider client={customer}>
        <ActionConfigForm
          action={current}
          onChange={(next) => {
            setCurrent(next);
            onChange(next);
          }}
        />
      </QueryClientProvider>
    );
  }
  const utils = render(<Pai inicial={action} />);
  return { ...utils, onChange };
}

describe("labels.ts names send_email", () => {
  it("is in ACTION_LABELS and ActionType, with its own phrase", () => {
    const types = Object.keys(ACTION_LABELS) as ActionType[];
    expect(types).toContain("send_email");
    expect(ACTION_LABELS.send_email).toMatch(/Email/i);
  });
});

describe("ActionConfigForm: the email form", () => {
  beforeEach(() => vi.mocked(apiClient.get).mockReset());

  it("defaultActionConfig is born with recipient Contact and an empty fixed address", () => {
    expect(defaultActionConfig("send_email")).toEqual({
      type: "send_email",
      config: { destinatario: "contato", email_fixo: "", membro_id: "", assunto: "", corpo: "", formato: "texto" },
    });
  });

  it("renders recipient, subject and body", () => {
    build(defaultActionConfig("send_email"));
    expect(screen.getByText("Recipient")).toBeInTheDocument();
    expect(screen.getByText("Subject")).toBeInTheDocument();
    expect(screen.getByText("Email body")).toBeInTheDocument();


    expect(
      screen.getByText(/The send uses the email configured in Admin › Email \(SMTP or Resend\)\./i),
    ).toBeInTheDocument();
  });

  it("choosing Fixed address reveals the address field", () => {
    const { container, onChange } = build(defaultActionConfig("send_email"));
    const trigger = container.querySelector("button");
    expect(trigger, "o seletor do destinatário não renderizou gatilho").not.toBeNull();

    fireEvent.click(trigger!);
    fireEvent.click(screen.getByText("Fixed address"));

    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ type: "send_email", config: expect.objectContaining({ destinatario: "fixo" }) }),
    );
    expect(screen.getByText("Email address")).toBeInTheDocument();
  });

  it("what the person writes in the subject arrives at the rule", () => {
    const { onChange } = build(defaultActionConfig("send_email"));
    const subject = screen.getByPlaceholderText("Your trip to {{destino}}");
    fireEvent.change(subject, { target: { value: "Seu voucher" } });
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ config: expect.objectContaining({ assunto: "Seu voucher" }) }),
    );
  });
});

function ruleWithEmail(config: Partial<Extract<ActionItem, { type: "send_email" }>["config"]>) {
  const base = defaultActionConfig("send_email");
  if (base.type !== "send_email") throw new Error("defaultActionConfig mudou de tipo");
  return {
    name: "Voucher por e-mail",
    trigger_event: "lead.created",
    conditions: [],
    actions: [{ type: "send_email", config: { ...base.config, assunto: "Seu voucher", corpo: "Olá {{nome}}", ...config } }],
    trigger_config: {},
  };
}

describe("what the editor produces passes into the rule schema", () => {
  it.each(["contato", "dono_do_lead"] as const)(
    "recipient %s saves with the empty fixed address (and does not save the empty one)",
    (recipient) => {
      const r = createAutomationRuleSchema.safeParse(ruleWithEmail({ destinatario: recipient }));
      expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);

      expect(JSON.parse(JSON.stringify(r.data?.actions[0]?.config))).not.toHaveProperty("email_fixo");

      const u = updateAutomationRuleSchema.safeParse(ruleWithEmail({ destinatario: recipient }));
      expect(u.success, JSON.stringify(u.error?.issues)).toBe(true);
    },
  );

  it("fixed address WITHOUT address is refused at the door, with phrase in Portuguese", () => {
    const r = createAutomationRuleSchema.safeParse(ruleWithEmail({ destinatario: "fixo" }));
    expect(r.success).toBe(false);
    const issue = r.error?.issues[0];
    expect(issue?.path).toEqual(["actions", 0, "config", "email_fixo"]);
    expect(issue?.message).toBe("Enter the email address that receives this rule's sends.");
  });

  it("fixed address with invalid address is refused in Portuguese", () => {
    const r = createAutomationRuleSchema.safeParse(
      ruleWithEmail({ destinatario: "fixo", email_fixo: "nao-e-email" }),
    );
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toBe("Invalid email");
  });

  it("fixed address with valid address saves and records the address", () => {
    const r = createAutomationRuleSchema.safeParse(
      ruleWithEmail({ destinatario: "fixo", email_fixo: "vendas@agencia.com.br" }),
    );
    expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
    expect(r.data?.actions[0]?.config).toMatchObject({ email_fixo: "vendas@agencia.com.br" });
  });
});
