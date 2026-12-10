import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/hooks/auth/AuthProvider", () => ({ useActiveOrg: () => ({ country: "BR" }) }));

import { PersonWithContactForm } from "@/components/crm-b2b/FormPersonWithContact";

const fetchFalse = vi.fn();

function answer(status: number, body: unknown) {
  return { ok: status < 400, status, json: async () => body } as Response;
}

function build() {
  const onSaved = vi.fn();
  const onSecondary = vi.fn();
  render(
    <PersonWithContactForm
      empresaId="emp-1"
      rotuloSecundario="Skip for now"
      onSecundario={onSecondary}
      onSalvo={onSaved}
    />,
  );
  return { onSalvo: onSaved, onSecundario: onSecondary };
}

beforeEach(() => {
  fetchFalse.mockReset();
  vi.stubGlobal("fetch", fetchFalse);
});
afterEach(() => vi.unstubAllGlobals());

describe("FormPessoaComContato", () => {
  it("records the company route and notifies who called", async () => {
    fetchFalse.mockResolvedValue(answer(201, { data: {} }));
    const { onSalvo: onSaved } = build();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Ana Souza" } });
    fireEvent.change(screen.getByLabelText("Phone / WhatsApp"), { target: { value: "11999998888" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    const [url, init] = fetchFalse.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/v1/companies/emp-1/contatos");
    expect(JSON.parse(init.body as string)).toMatchObject({ full_name: "Ana Souza", phone_number: "11999998888" });
  });

  it("validation refused: shows the field phrase, not the generic text", async () => {
    fetchFalse.mockResolvedValue(
      answer(422, {
        error: {
          message: "Invalid data.",
          details: { issues: [{ message: "Telefone deve ter DDD + número." }] },
        },
      }),
    );
    const { onSalvo: onSaved } = build();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Ana" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Telefone deve ter DDD + número.");
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("telephone repeated (409): shows the message from the server and does not complete", async () => {
    fetchFalse.mockResolvedValue(answer(409, { error: { message: "A contact with this phone number already exists." } }));
    const { onSalvo: onSaved } = build();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Ana" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("A contact with this phone number already exists.");
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("the secondary button doesn't record anything and without a name the Save is turned off", () => {
    const { onSecundario: onSecondary } = build();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Skip for now" }));
    expect(onSecondary).toHaveBeenCalledTimes(1);
    expect(fetchFalse).not.toHaveBeenCalled();
  });
});
