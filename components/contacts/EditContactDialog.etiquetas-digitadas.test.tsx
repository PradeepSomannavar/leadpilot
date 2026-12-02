import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Contact } from "@/lib/types/contacts";
import { EditContactDialog } from "@/components/contacts/EditContactDialog";

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => ({ currency: "BRL", country: null, orgId: "org-1" }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

const CONTACT = {
  id: "ct-2732",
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

function wrap(ui: ReactNode) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

let search: ReturnType<typeof vi.fn>;

beforeEach(() => {
  search = vi.fn(async (entry: unknown) => {
    const url = typeof entry === "string" ? entry : String((entry as Request)?.url ?? "");
    const bodyLocal = url.includes("/api/v1/contact-tags") ? { data: [] } : { data: { contact: CONTACT } };
    return new Response(JSON.stringify(bodyLocal), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", search);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function bodyOfPatch(): Record<string, unknown> {
  const call = search.mock.calls.find(([url]) => String(url).includes("/api/v1/contacts/"));
  expect(call, "o diálogo não mandou PATCH nenhum").toBeTruthy();
  const init = call?.[1] as RequestInit | undefined;
  expect(String(init?.method).toUpperCase()).toBe("PATCH");
  return JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
}

describe("EditContactDialog · typed tags without Enter (issue #2732)", () => {
  it("Typing a NEW tag and saving without Enter saves the tag", async () => {
    const user = userEvent.setup();
    wrap(
      <EditContactDialog contact={CONTACT} open onOpenChange={vi.fn()} vocabulario={["vip"]} />,
    );

    await user.type(screen.getByLabelText("Add tag"), "cliente diamante");
    expect(screen.getByTestId("criar-etiqueta")).toHaveTextContent("cliente diamante");

    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(search).toHaveBeenCalled());
    expect(bodyOfPatch().tags).toEqual(["cliente diamante"]);
  });

  it("Typing an EXISTING tag without Enter saves only one", async () => {
    const user = userEvent.setup();
    wrap(
      <EditContactDialog
        contact={CONTACT}
        open
        onOpenChange={vi.fn()}
        vocabulario={["cliente ouro"]}
      />,
    );

    await user.type(screen.getByLabelText("Add tag"), "cliente ouro");
    expect(screen.queryByTestId("criar-etiqueta")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(search).toHaveBeenCalled());
    expect(bodyOfPatch().tags).toEqual(["cliente ouro"]);
  });

  it("Saving reuses existing spelling through this path, preserving accents", async () => {
    const user = userEvent.setup();
    wrap(
      <EditContactDialog
        contact={CONTACT}
        open
        onOpenChange={vi.fn()}
        vocabulario={["são paulo"]}
      />,
    );

    await user.type(screen.getByLabelText("Add tag"), "sao paulo");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(search).toHaveBeenCalled());
    expect(bodyOfPatch().tags).toEqual(["são paulo"]);
  });

  it("Enter still creates a chip in the record with a single PATCH entry", async () => {
    const user = userEvent.setup();
    wrap(
      <EditContactDialog
        contact={CONTACT}
        open
        onOpenChange={vi.fn()}
        vocabulario={["são paulo"]}
      />,
    );

    await user.type(screen.getByLabelText("Add tag"), "sao paulo{Enter}");

    expect(screen.getByLabelText("Remove tag são paulo")).toBeInTheDocument();
    expect(screen.queryByTestId("sugestao-sao paulo")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(search).toHaveBeenCalled());
    expect(bodyOfPatch().tags).toEqual(["são paulo"]);
  });
});

function mount(contact: Contact, open: boolean) {
  return (
    <QueryClientProvider client={qcFixed}>
      <EditContactDialog contact={contact} open={open} onOpenChange={vi.fn()} vocabulario={["vip"]} />
    </QueryClientProvider>
  );
}
const qcFixed = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });

function patches(): Record<string, unknown>[] {
  return search.mock.calls
    .filter(([url]) => String(url).includes("/api/v1/contacts/"))
    .map(([, init]) =>
      JSON.parse(String((init as RequestInit | undefined)?.body ?? "{}")),
    ) as Record<string, unknown>[];
}

describe("EditContactDialog · pending input does not survive closing the dialog (record, #2831)", () => {
  it("Typing, CANCELING, reopening and saving does NOT save canceled text", async () => {
    const user = userEvent.setup();
    const r = render(mount(CONTACT, true));
    await user.type(screen.getByLabelText("Add tag"), "cliente cancelado");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    r.rerender(mount(CONTACT, false));
    r.rerender(mount(CONTACT, true));
    expect(screen.getByLabelText("Add tag")).toHaveValue("");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(search).toHaveBeenCalled());
    expect(bodyOfPatch().tags).toEqual([]);
  });

  it("Saving without Enter, reopening, REMOVING the chip and saving removes the tag", async () => {
    const user = userEvent.setup();
    const r = render(mount(CONTACT, true));
    await user.type(screen.getByLabelText("Add tag"), "cliente diamante");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(patches()).toHaveLength(1));
    const saved = { ...CONTACT, tags: ["cliente diamante"] };
    r.rerender(mount(saved, false));
    r.rerender(mount(saved, true));
    await user.click(screen.getByLabelText("Remove tag cliente diamante"));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(patches()).toHaveLength(2));
    expect(patches()[1]?.tags).toEqual([]);
  });
});
