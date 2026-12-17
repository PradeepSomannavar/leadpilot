import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CreateContactResult } from "@/app/api/v1/contacts/_handler";
import type { ApiSuccess } from "@/lib/api/wrappers";
import type { Contact } from "@/lib/types/contacts";
import { NewContactDialog } from "@/components/contacts/NewContactDialog";

const { orgPais: orgCountry } = vi.hoisted(() => ({ orgPais: { valor: null as string | null } }));

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => ({ currency: "BRL", country: orgCountry.valor }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

const CONTACT = {
  id: "ct-77",
  organization_id: "org-1",
  name: "Joana Prado",
  display_name: null,
  email: null,
  email_normalized: null,
  phone_number: null,
  cpf_available: false,
  birthdate: null,
  is_blocked: false,
  is_personal: false,
  blocked_reason: null,
  is_anonymized: false,
  anonymized_at: null,
  is_merged_into: null,
  merged_at: null,
  consent: {},
  tags: [],
  source: "manual",
  source_metadata: {},
  custom_fields: {},
  created_at: "2026-09-14T10:00:00.000Z",
  updated_at: "2026-09-14T10:00:00.000Z",
  last_activity_at: null,
  first_service_at: null,
  ai_opt_out: false,
} satisfies Contact;

const BODY_OF_ROUTE: ApiSuccess<CreateContactResult> = {
  data: { contact: CONTACT, action: "created" },
};

const CEP_OK = {
  cep: "80000-000",
  street: "Rua XV de Novembro",
  district: "Centro",
  city: "Curitiba",
  state: "PR",
};

let bodyOfPost: Record<string, unknown> | null = null;
let callsOfCep = 0;
let cepHeld: Promise<void> | null = null;

function WindowOfRegistration() {
  const [openLocal, setOpen] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Abrir de novo
      </button>
      <NewContactDialog open={openLocal} onOpenChange={setOpen} />
    </>
  );
}

function holdCep(): () => void {
  let drop = () => {};
  cepHeld = new Promise<void>((resolve) => {
    drop = resolve;
  });
  return drop;
}

function wrap(ui: ReactNode) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  bodyOfPost = null;
  callsOfCep = 0;
  cepHeld = null;
  orgCountry.valor = null;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: unknown, init?: RequestInit) => {
      const target = String(url);
      if (target.includes("/api/v1/contact-tags")) {
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (target.includes("/api/v1/contacts/cep")) {
        callsOfCep += 1;
        if (cepHeld) await cepHeld;
        return new Response(JSON.stringify({ data: CEP_OK }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      bodyOfPost = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return new Response(JSON.stringify(BODY_OF_ROUTE), {
        status: 201,
        headers: { "content-type": "application/json" },
      });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("Registration with an address", () => {
  it("Has all seven fields and CEP populates street, district, city and state", async () => {
    const user = userEvent.setup();
    wrap(<NewContactDialog open onOpenChange={vi.fn()} nomeInicial="Joana Prado" />);

    for (const label of ["Postal code", "State", "Street", "Number", "Address line 2", "Neighborhood", "City"]) {
      expect(screen.getByLabelText(label)).toBeInTheDocument();
    }

    await user.type(screen.getByLabelText("Postal code"), "80000-000");
    await user.tab();

    await waitFor(() =>
      expect(screen.getByLabelText("Street")).toHaveValue("Rua XV de Novembro"),
    );
    expect(screen.getByLabelText("Neighborhood")).toHaveValue("Centro");
    expect(screen.getByLabelText("City")).toHaveValue("Curitiba");
    expect(screen.getByLabelText("State")).toHaveValue("PR");
  });

  it("Sends the typed address in the registration body", async () => {
    const user = userEvent.setup();
    wrap(<NewContactDialog open onOpenChange={vi.fn()} nomeInicial="Joana Prado" />);

    await user.type(screen.getByLabelText("Postal code"), "80000-000");
    await user.tab();
    await waitFor(() => expect(screen.getByLabelText("City")).toHaveValue("Curitiba"));
    await user.type(screen.getByLabelText("Number"), "120");
    await user.type(screen.getByLabelText("Address line 2"), "apto 42");
    await user.click(screen.getByRole("button", { name: /Create contact/i }));

    await waitFor(() => expect(bodyOfPost).not.toBeNull());
    expect(bodyOfPost).toMatchObject({
      name: "Joana Prado",
      zip_code: "80000-000",
      street: "Rua XV de Novembro",
      number: "120",
      complement: "apto 42",
      district: "Centro",
      city: "Curitiba",
      state: "PR",
    });
  });

  it("A contact WITHOUT an address remains valid: no address field enters the body", async () => {
    const user = userEvent.setup();
    wrap(<NewContactDialog open onOpenChange={vi.fn()} nomeInicial="Joana Prado" />);

    await user.click(screen.getByRole("button", { name: /Create contact/i }));

    await waitFor(() => expect(bodyOfPost).not.toBeNull());
    for (const field of [
      "zip_code",
      "street",
      "number",
      "complement",
      "district",
      "city",
      "state",
    ]) {
      expect(bodyOfPost).not.toHaveProperty(field);
    }
  });

  it("A 7-digit CEP does not query or prevent registration", async () => {
    const user = userEvent.setup();
    wrap(<NewContactDialog open onOpenChange={vi.fn()} nomeInicial="Joana Prado" />);

    await user.type(screen.getByLabelText("Postal code"), "8000000");
    await user.tab();

    expect(await screen.findByText("Postal code must have 8 digits.")).toBeInTheDocument();
    expect(callsOfCep).toBe(0);

    await user.click(screen.getByRole("button", { name: /Create contact/i }));
    await waitFor(() => expect(bodyOfPost).not.toBeNull());
    expect(bodyOfPost).toMatchObject({ zip_code: "8000000" });
  });

  it("An organization outside Brasil does not query an 8-digit code and saves it unchanged", async () => {
    orgCountry.valor = "PT";
    const user = userEvent.setup();
    wrap(<NewContactDialog open onOpenChange={vi.fn()} nomeInicial="Joana Prado" />);

    await user.type(screen.getByLabelText("Postal code"), "12345678");
    await user.tab();
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));

    expect(callsOfCep).toBe(0);
    await user.click(screen.getByRole("button", { name: /Create contact/i }));
    await waitFor(() => expect(bodyOfPost).not.toBeNull());
    expect(bodyOfPost).toMatchObject({ zip_code: "12345678" });
  });

  it("A response arriving after cancellation does not enter the next registration", async () => {
    const dropCep = holdCep();
    const user = userEvent.setup();
    wrap(<WindowOfRegistration />);

    await user.type(screen.getByLabelText("Postal code"), "80000-000");
    await user.tab();
    await waitFor(() => expect(callsOfCep).toBe(1));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByLabelText("Postal code")).not.toBeInTheDocument());

    dropCep();
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    await user.click(screen.getByRole("button", { name: "Abrir de novo" }));

    expect(await screen.findByLabelText("Postal code")).toHaveValue("");
    expect(screen.getByLabelText("Street")).toHaveValue("");
    expect(screen.getByLabelText("City")).toHaveValue("");
  });

  it("A response for a CEP already changed by the user does not overwrite current input", async () => {
    const dropCepLocal = holdCep();
    const user = userEvent.setup();
    wrap(<NewContactDialog open onOpenChange={vi.fn()} nomeInicial="Joana Prado" />);

    await user.type(screen.getByLabelText("Postal code"), "80000-000");
    await user.tab();
    await waitFor(() => expect(callsOfCep).toBe(1));
    await user.clear(screen.getByLabelText("Postal code"));
    await user.type(screen.getByLabelText("Postal code"), "80100");

    dropCepLocal();
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));

    expect(screen.getByLabelText("Postal code")).toHaveValue("80100");
    expect(screen.getByLabelText("Street")).toHaveValue("");
  });
});
