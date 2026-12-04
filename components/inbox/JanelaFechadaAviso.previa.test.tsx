import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderTemplateBody } from "@/lib/channels/meta/render-template";

const mutate = vi.fn();

const COMPONENTS_PROMO = [
  { type: "HEADER", format: "TEXT", text: "Olá {{1}}" },
  { type: "BODY", text: "Seu cupom {{1}} vale até {{2}}." },
  { type: "FOOTER", text: "Mensagem automática." },
  {
    type: "BUTTONS",
    buttons: [
      { type: "QUICK_REPLY", text: "Quero participar" },
      { type: "URL", text: "Ver oferta", url: "https://loja.exemplo/oferta-{{1}}" },
    ],
  },
];

const SLOTS_PROMO = [
  { key: "1", expects: "text", onde: "header", valueKey: "header:1" },
  { key: "1", expects: "text", onde: "corpo", valueKey: "1" },
  { key: "2", expects: "text", onde: "corpo", valueKey: "2" },
  { key: "1", expects: "url_suffix", onde: "botão 2 (url)", valueKey: "button1:1" },
];

const COMPONENTS_NOTICE = [
  { type: "HEADER", format: "IMAGE" },
  { type: "BODY", text: "Aviso automático." },
  { type: "FOOTER", text: "Equipe comercial" },
  { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "Got it" }] },
];

const TEMPLATES = [
  {
    name: "promo_oferta",
    language: "pt_BR",
    status: "APPROVED",
    slots: SLOTS_PROMO,
    savedValues: {},
    components: COMPONENTS_PROMO,
  },
  {
    name: "aviso_debriefing_adv",
    language: "pt_BR",
    status: "APPROVED",
    slots: [{ key: "1", expects: "image", onde: "header", valueKey: "header:1" }],
    savedValues: {},
    components: COMPONENTS_NOTICE,
  },
];

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  useQuery: () => ({ data: { data: { templates: TEMPLATES } } }),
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

const PROMO = "promo_oferta|pt_BR";
const NOTICE = "aviso_debriefing_adv|pt_BR";

async function choose(user: ReturnType<typeof userEvent.setup>, value: string) {
  await user.selectOptions(screen.getByRole("combobox"), value);
}

function boxOfPreview(): HTMLElement {
  return screen.getByTestId("previa-modelo");
}

describe("Real-time template preview in a closed window", () => {
  beforeEach(() => {
    mutate.mockClear();
  });

  it("Without a selected template, no preview appears — nothing to show yet", async () => {
    mount();
    expect(screen.queryByTestId("previa-modelo")).toBeNull();
  });

  it("Selecting shows the COMPLETE message preview: header, body, footer and buttons", async () => {
    const user = userEvent.setup();
    mount();
    await choose(user, PROMO);

    const preview = boxOfPreview();
    expect(preview).toBeInTheDocument();
    expect(screen.getByTestId("previa-cabecalho")).toHaveTextContent("Olá");
    expect(screen.getByTestId("previa-corpo")).toHaveTextContent(
      "Seu cupom {{1}} vale até {{2}}.",
    );
    expect(screen.getByTestId("previa-rodape")).toHaveTextContent("Mensagem automática.");
    expect(screen.getByTestId("previa-botoes")).toHaveTextContent("Quero participar");
    expect(screen.getByTestId("previa-botoes")).toHaveTextContent("Ver oferta");
  });

  it("While typing, every {{n}} immediately becomes its value and missing values remain highlighted", async () => {
    const user = userEvent.setup();
    mount();
    await choose(user, PROMO);

    expect(screen.getByTestId("previa-corpo")).toHaveTextContent("{{1}}");
    expect(screen.getAllByTestId("parametro-em-falta").length).toBeGreaterThan(0);

    await user.type(screen.getByLabelText("corpo — {{1}}"), "R$20");

    expect(screen.getByTestId("previa-corpo")).toHaveTextContent("Seu cupom R$20 vale até {{2}}.");
    const missing = screen.getAllByTestId("parametro-em-falta").map((n) => n.textContent);
    expect(missing).toContain("{{2}}");
    expect(screen.getByTestId("previa-corpo").textContent).not.toContain("{{1}}");
    expect(screen.getByTestId("previa-cabecalho").textContent).toContain("{{1}}");
    expect(screen.getByTestId("previa-botoes").textContent).toContain("{{1}}");
  });

  it("A media header renders the image from the provided link", async () => {
    const user = userEvent.setup();
    mount();
    await choose(user, NOTICE);

    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByTestId("previa-midia")).toHaveTextContent(/link/i);

    await user.type(screen.getByRole("textbox"), "https://exemplo.com/capa.jpg");

    const img = screen.getByRole("img");
    expect(img).toHaveAttribute("src", "https://exemplo.com/capa.jpg");
  });

  it("Sending is disabled while any required field is empty", async () => {
    const user = userEvent.setup();
    mount();
    await choose(user, PROMO);

    expect(screen.getByRole("button", { name: /Send template/ })).toBeDisabled();
    expect(mutate).not.toHaveBeenCalled();
  });

  it("⭐ The preview uses the SAME function as send text — they never diverge", async () => {
    const user = userEvent.setup();
    mount();
    await choose(user, PROMO);

    await user.type(screen.getByLabelText("header — {{1}}"), "Ana");
    await user.type(screen.getByLabelText("corpo — {{1}}"), "R$20");
    await user.type(screen.getByLabelText("corpo — {{2}}"), "30/11");
    await user.type(screen.getByLabelText(/URL suffix/), "black-friday");

    const button = screen.getByRole("button", { name: /Send template/ });
    expect(button).toBeEnabled();
    await user.click(button);

    expect(mutate).toHaveBeenCalledTimes(1);
    const sent = mutate.mock.calls[0]![0] as {
      template_values: Record<string, string>;
    };
    expect(sent.template_values).toEqual({
      "header:1": "Ana",
      "1": "R$20",
      "2": "30/11",
      "button1:1": "black-friday",
    });

    const textOfSending = renderTemplateBody(
      COMPONENTS_PROMO,
      sent.template_values,
      { name: "promo_oferta", language: "pt_BR" },
    );
    expect(textOfSending).toBe("Olá Ana\n\nSeu cupom R$20 vale até 30/11.");

    const previewLocal = boxOfPreview().textContent ?? "";
    for (const part of textOfSending.split("\n\n")) {
      expect(previewLocal).toContain(part);
    }
    expect(previewLocal).toContain("Mensagem automática.");
    expect(previewLocal).toContain("https://loja.exemplo/oferta-black-friday");
  });
});
