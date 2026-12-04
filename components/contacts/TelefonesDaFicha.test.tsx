import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api/types";
import type { Contact } from "@/lib/types/contacts";

const deps = vi.hoisted(() => ({
  adicionar: vi.fn(),
  editarExtra: vi.fn(),
  editarPrincipal: vi.fn(),
  remover: vi.fn(),
  tornar: vi.fn(),
}));

vi.mock("@/hooks/contacts/useAdicionarTelefone", () => ({
  useAdicionarTelefone: () => deps.adicionar(),
}));
vi.mock("@/hooks/contacts/useEditarTelefone", () => ({
  useEditarTelefone: () => deps.editarExtra(),
}));
vi.mock("@/hooks/contacts/useEditarTelefonePrincipal", () => ({
  useEditarTelefonePrincipal: () => deps.editarPrincipal(),
}));
vi.mock("@/hooks/contacts/useRemoverTelefone", () => ({
  useRemoverTelefone: () => deps.remover(),
}));
vi.mock("@/hooks/contacts/useTornarTelefonePrincipal", () => ({
  useTornarTelefonePrincipal: () => deps.tornar(),
}));

window.HTMLElement.prototype.scrollIntoView = vi.fn();
window.HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
window.HTMLElement.prototype.setPointerCapture = vi.fn();
window.HTMLElement.prototype.releasePointerCapture = vi.fn();
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

import { TelefonesDaFicha } from "./TelefonesDaFicha";

function record(withLabel = false): Contact {
  return {
    id: "c1",
    organization_id: "o1",
    name: "Ana",
    display_name: "Ana",
    email: null,
    email_normalized: null,
    phone_number: "+351912345678",
    phone_type: "celular",
    phone_whatsapp: "nao_sei",
    additional_phones: [
      {
        id: "p-casa",
        phone_number: "+351913333444",
        type: "fixo",
        whatsapp: "nao_sei",
        label: withLabel ? "casa" : null,
        origin: "manual",
        created_at: "2026-11-01T00:00:00Z",
      },
    ],
  } as unknown as Contact;
}

function mutation(mutateAsync = vi.fn()) {
  return { mutateAsync, isPending: false };
}

beforeEach(() => {
  vi.clearAllMocks();
  deps.adicionar.mockReturnValue(mutation(vi.fn().mockResolvedValue({ id: "p-novo" })));
  deps.editarExtra.mockReturnValue(mutation());
  deps.editarPrincipal.mockReturnValue(mutation());
  deps.remover.mockReturnValue(mutation());
  deps.tornar.mockReturnValue(mutation(vi.fn().mockResolvedValue({})));
});

async function addNumber(number: string) {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Add phone" }));
  await user.type(screen.getByLabelText("Number"), number);
  await user.click(screen.getByRole("button", { name: "Save" }));
}

describe("TelefonesDaFicha — server message reaches the screen (#4242)", () => {
  it("422 with E.164 wording appears unchanged without an area-code message", async () => {
    deps.adicionar.mockReturnValue(
      mutation(
        vi
          .fn()
          .mockRejectedValue(
            new ApiError(
              422,
              "invalid_phone",
              undefined,
              "req-1",
              "Phone must be in E.164 format (+351912345678)",
            ),
          ),
      ),
    );

    render(<TelefonesDaFicha contato={record()} podeEditar />);
    await addNumber("912345678");

    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Phone must be in E.164 format (+351912345678)");
    expect(alert.textContent).not.toContain("DDD");
  });

  it("A response without a message uses local text that does not mention area codes", async () => {
    deps.adicionar.mockReturnValue(
      mutation(
        vi.fn().mockRejectedValue(new ApiError(422, "invalid_phone", undefined, "req-2")),
      ),
    );

    render(<TelefonesDaFicha contato={record()} podeEditar />);
    await addNumber("912345678");

    const alertLocal = screen.getByRole("alert");
    expect(alertLocal.textContent).toContain("Enter the phone in E.164 format, with the country code.");
    expect(alertLocal.textContent).not.toContain("DDD");
  });
});

describe("TelefonesDaFicha — make-primary action with label (#4242)", () => {
  it("Switches directly without a discard notice: the label follows the number", async () => {
    const make = vi.fn().mockResolvedValue({});
    deps.tornar.mockReturnValue(mutation(make));

    render(<TelefonesDaFicha contato={record(true)} podeEditar />);
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Make primary" }));

    expect(make).toHaveBeenCalledWith("p-casa");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/descartad/)).toBeNull();
  });
});

describe("TelefonesDaFicha — happy path unchanged (#4242)", () => {
  it("Adds the number with type, WhatsApp and label, then closes the form", async () => {
    const add = vi.fn().mockResolvedValue({ id: "p-novo" });
    deps.adicionar.mockReturnValue(mutation(add));

    render(<TelefonesDaFicha contato={record()} podeEditar />);
    await addNumber("+5511999998888");

    expect(add).toHaveBeenCalledWith({
      phone_number: "+5511999998888",
      type: "celular",
      whatsapp: "nao_sei",
      label: undefined,
    });
    expect(screen.queryByLabelText("Number")).toBeNull();
  });
});
