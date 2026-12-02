import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("@/hooks/auth/AuthProvider", () => ({ useLocaleDaOrgAtiva: () => "pt-BR" }));
vi.mock("@/hooks/contacts/useTelefoneExemplo", () => ({
  useTelefoneExemplo: () => "+595 981 000 000",
}));

import { FormularioDaDefinicao, type CorpoDoModelo } from "./FormularioDaDefinicao";

function mount() {
  const sentItems: CorpoDoModelo[] = [];
  const { container } = render(<FormularioDaDefinicao onEnviar={(c) => sentItems.push(c)} />);
  fireEvent.change(screen.getByLabelText("Template name"), { target: { value: "boas_vindas" } });
  return { container, enviados: sentItems, corpo: screen.getByLabelText("Content") };
}

const counter = (container: HTMLElement, field: string) =>
  container.querySelector<HTMLElement>(`[data-contador="${field}"]`);
const errorLocal = (container: HTMLElement, fieldLocal: string) =>
  container.querySelector<HTMLElement>(`[data-erro-do-campo="${fieldLocal}"]`);
const send = () => screen.getByRole("button", { name: "Submit for review" });

describe("Body counter", () => {
  it("Shows `1024/1024` at the limit and allows sending", () => {
    const { container, enviados: sentItemsLocal, corpo: body } = mount();

    fireEvent.change(body, { target: { value: "a".repeat(1024) } });

    expect(counter(container, "corpo")?.textContent).toBe("1024/1024");
    expect(counter(container, "corpo")?.getAttribute("data-excedido")).toBeNull();
    expect(errorLocal(container, "corpo")).toBeNull();
    expect(send()).toBeEnabled();
    fireEvent.click(send());
    expect(sentItemsLocal).toHaveLength(1);
  });

  it("At `1025`, the counter shows overflow as a visible BLOCKING ERROR", () => {
    const { container, enviados: sentItemsLocal2, corpo: bodyLocal } = mount();

    fireEvent.change(bodyLocal, { target: { value: "a".repeat(1025) } });

    expect((bodyLocal as HTMLTextAreaElement).value).toHaveLength(1025);
    expect(counter(container, "corpo")?.textContent).toBe("1025/1024");
    expect(counter(container, "corpo")?.getAttribute("data-excedido")).toBe("true");

    const message = errorLocal(container, "corpo");
    expect(message, "o campo culpado tem de dizer o que estourou").not.toBeNull();
    expect(message?.textContent).toContain("1025");
    expect(message?.textContent).toContain("1024");

    expect(send()).toBeDisabled();
    fireEvent.click(send());
    expect(sentItemsLocal2).toHaveLength(0);
  });

  it("Returning within the limit enables sending again", () => {
    const { container, enviados: sentItemsLocal3, corpo: bodyLocal2 } = mount();

    fireEvent.change(bodyLocal2, { target: { value: "a".repeat(1025) } });
    expect(send()).toBeDisabled();

    fireEvent.change(bodyLocal2, { target: { value: "a".repeat(1024) } });
    expect(errorLocal(container, "corpo")).toBeNull();
    expect(send()).toBeEnabled();
    fireEvent.click(send());
    expect(sentItemsLocal3).toHaveLength(1);
  });
});

describe("Other fields count too", () => {
  it("Footer and header show their own limit and error", () => {
    const { container } = mount();

    fireEvent.change(screen.getByLabelText("Footer"), { target: { value: "b".repeat(61) } });
    fireEvent.change(screen.getByLabelText("Text header"), {
      target: { value: "c".repeat(61) },
    });

    expect(counter(container, "rodape")?.textContent).toBe("61/60");
    expect(counter(container, "cabecalhoTexto")?.textContent).toBe("61/60");
    expect(errorLocal(container, "rodape")).not.toBeNull();
    expect(errorLocal(container, "cabecalhoTexto")).not.toBeNull();
    expect(send()).toBeDisabled();
  });
});

describe("Body variables", () => {
  it("A variable without an example BLOCKS sending and identifies the number", () => {
    const { container, enviados: sentItemsLocal4, corpo: bodyLocal3 } = mount();

    fireEvent.change(bodyLocal3, { target: { value: "Olá {{1}}, seu pedido {{2}} saiu" } });

    expect(screen.getByLabelText("Value example 1")).toBeTruthy();
    expect(screen.getByLabelText("Value example 2")).toBeTruthy();

    const notices = () =>
      Array.from(container.querySelectorAll('[data-erro-do-campo="exemploDaVariavel"]'))
        .map((e) => e.textContent ?? "")
        .join(" | ");
    expect(notices()).toContain("1");
    expect(notices()).toContain("2");
    expect(send()).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Value example 1"), {
      target: { value: "Ana" },
    });
    expect(notices()).toContain("2");
    expect(notices()).not.toContain("variável 1 ");
    expect(send()).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Value example 2"), {
      target: { value: "1234" },
    });
    expect(errorLocal(container, "exemploDaVariavel")).toBeNull();
    expect(send()).toBeEnabled();
    fireEvent.click(send());
    expect(sentItemsLocal4).toHaveLength(1);
  });

  it("A body without variables requires no examples", () => {
    const { container, enviados: sentItemsLocal5, corpo: bodyLocal4 } = mount();

    fireEvent.change(bodyLocal4, { target: { value: "Só texto, sem variável" } });

    expect(errorLocal(container, "exemploDaVariavel")).toBeNull();
    expect(screen.queryByLabelText("Value example 1")).toBeNull();
    fireEvent.click(send());
    expect(sentItemsLocal5).toHaveLength(1);
  });
});
