import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

const mutate = vi.fn();

const savedItems: { valores: Record<string, string> } = { valores: {} };

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  useQuery: () => ({
    data: {
      data: {
        templates: [
          {
            name: "aviso_debriefing_adv",
            language: "pt_BR",
            status: "APPROVED",
            slots: [
              { key: "1", expects: "image", onde: "header", valueKey: "header:1" },
            ],
            savedValues: savedItems.valores,
            components: [{ type: "BODY", text: "Aviso automático." }],
          },
        ],
      },
    },
  }),
}));

vi.mock("@/hooks/inbox/useSendMessage", () => ({
  useSendMessage: () => ({ mutate, isPending: false }),
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock("@/lib/channels/templates-fonte", () => ({
  fonteDeTemplates: () => "oficial",
  rotaDeTemplates: () => "/api/v1/channels/templates",
}));

import { JanelaFechadaAviso } from "./JanelaFechadaAviso";

function mount() {
  return render(
    <JanelaFechadaAviso
      conversationId="c1"
      provider="canal-com-definicoes"
      motivo="Janela fechada."
    />,
  );
}

describe("Closed-window notice", () => {
  beforeEach(() => {
    mutate.mockClear();
    savedItems.valores = {};
  });

  it("Does not allow sending while a template has a blank value", async () => {
    const user = userEvent.setup();
    mount();

    await user.selectOptions(
      screen.getByRole("combobox"),
      "aviso_debriefing_adv|pt_BR",
    );

    expect(screen.getByRole("button", { name: /Send template/ })).toBeDisabled();
    expect(mutate).not.toHaveBeenCalled();
  });

  it("Sends values under the slot address key", async () => {
    const user = userEvent.setup();
    mount();

    await user.selectOptions(
      screen.getByRole("combobox"),
      "aviso_debriefing_adv|pt_BR",
    );
    await user.type(screen.getByRole("textbox"), "https://exemplo.com/capa.jpg");

    const button = screen.getByRole("button", { name: /Send template/ });
    expect(button).toBeEnabled();
    await user.click(button);

    expect(mutate).toHaveBeenCalledTimes(1);
    expect(mutate.mock.calls[0]![0]).toMatchObject({
      type: "template",
      template_name: "aviso_debriefing_adv",
      template_language: "pt_BR",
      template_values: { "header:1": "https://exemplo.com/capa.jpg" },
    });
  });

  it("The saved template link starts prefilled and enables sending", async () => {
    savedItems.valores = { "header:1": "https://exemplo.com/salva.jpg" };
    const user = userEvent.setup();
    mount();

    await user.selectOptions(
      screen.getByRole("combobox"),
      "aviso_debriefing_adv|pt_BR",
    );

    expect(screen.getByRole("textbox")).toHaveValue("https://exemplo.com/salva.jpg");
    expect(screen.getByRole("button", { name: /Send template/ })).toBeEnabled();
  });

  async function sendEReject(error_code: string, error_message: string) {
    savedItems.valores = { "header:1": "https://exemplo.com/salva.jpg" };
    const user = userEvent.setup();
    mount();
    await user.selectOptions(screen.getByRole("combobox"), "aviso_debriefing_adv|pt_BR");
    await user.click(screen.getByRole("button", { name: /Send template/ }));
    const { onSuccess } = mutate.mock.calls[0]![1] as { onSuccess: (r: unknown) => void };
    act(() => onSuccess({ data: { status: "failed", error_code, error_message } }));
    return vi.mocked(toast.error).mock.calls.at(-1) as [string, { description: string }];
  }

  it("A rejected template with raw channel text does not expose the internal address in its notice", async () => {
    const [title, options] = await sendEReject(
      "canal_x_error", "fetch failed http://servico-interno:3000/api/sendText",
    );
    expect(title).toBe("Couldn't send the template.");
    expect(options.description).toBe("This message couldn't be sent.");
  });

  it("The 21/09 case: the header value is missing and the notice explains that", async () => {
    const [, optionsLocal] = await sendEReject("canal_x_error", "template_missing_values: 1");
    expect(optionsLocal.description).toBe("A template variable's value is missing for this contact.");
  });

  it("Platform-rejected template (132000): shows the cause, not a connection-check message", async () => {
    const [, optionsLocal2] = await sendEReject(
      "meta_error", "meta_132000: (#132000) Number of parameters does not match the expected number of params",
    );
    expect(optionsLocal2.description).toBe("The values sent don't match the template's variables.");
  });

  it("Template rejected with a code lacking our wording (100): shows platform text", async () => {
    const [, optionsLocal3] = await sendEReject("meta_error", "meta_100: Parameter name is missing or empty");
    expect(optionsLocal3.description).toBe("(#100) Parameter name is missing or empty");
  });

  it("A template rejected by test mode uses our explanation in the notice", async () => {
    const [, optionsLocal4] = await sendEReject(
      "pre_go_live", "Automatic sending blocked by the channel's test mode.",
    );
    expect(optionsLocal4.description).toBe("Automatic sending blocked by the channel's test mode.");
  });
});
