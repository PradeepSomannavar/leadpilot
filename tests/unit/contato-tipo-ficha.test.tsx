import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CRMSidePanel } from "@/components/inbox/CRMSidePanel";
import { EditContactDialog } from "@/components/contacts/EditContactDialog";
import type { Contact } from "@/lib/types/contacts";


const patch = vi.fn();
const get = vi.fn();

vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (...args: unknown[]) => get(...args),
    post: vi.fn(),
    patch: (...args: unknown[]) => patch(...args),
  },
}));


vi.mock("@/components/inbox/TarefasDaDemanda", () => ({ TarefasDaDemanda: () => null }));
vi.mock("@/hooks/auth/AuthProvider", () => ({

  useActiveOrg: () => ({ currency: "BRL", country: null, orgId: "org-1" }),
  useAuth: () => ({ user: { support: null }, activeOrg: null }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/hooks/pipelines/useDefaultPipeline", () => ({
  useDefaultPipeline: () => ({ data: null, isError: false }),
}));
vi.mock("@/hooks/inbox/useConversationTags", () => ({
  useUpdateConversationTags: () => ({ mutate: vi.fn(), isPending: false }),
  useConversationTagVocabulary: () => ({ data: [] }),
}));
vi.mock("@/hooks/contacts/useContactTagVocabulary", () => ({
  useContactTagVocabulary: () => ({ data: [] }),
}));

const CONTACT_ID = "c0nt4t0-0000-4000-8000-000000000305";


const CONTACT_PROVIDER = {
  id: CONTACT_ID,
  organization_id: "org-1",
  name: "Operadora Sul",
  display_name: null,
  email: null,
  email_normalized: null,
  phone_number: null,
  cpf_available: false,
  birthdate: null,
  is_blocked: false,
  blocked_reason: null,
  is_personal: false,
  contact_type: "fornecedor",
  is_anonymized: false,
  anonymized_at: null,
  is_merged_into: null,
  merged_at: null,
  consent: {},
  tags: [],
  source: "manual",
  source_metadata: {},
  custom_fields: {},
  created_at: "2026-10-01T10:00:00.000Z",
  updated_at: "2026-10-01T10:00:00.000Z",
  last_activity_at: null,
  first_service_at: null,
  ai_opt_out: false,
} satisfies Contact;


const CONTACT_CUSTOMER = { ...CONTACT_PROVIDER, contact_type: "cliente" } satisfies Contact;

function involve(ui: ReactNode) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}


function bodyPatch(): Record<string, unknown> {
  expect(patch, "a ficha não mandou PATCH nenhum").toHaveBeenCalled();
  const [, sent] = patch.mock.calls.at(-1) as [string, Record<string, unknown>];
  return sent;
}

beforeEach(() => {
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
  Element.prototype.scrollIntoView = vi.fn();
  patch.mockReset();
  patch.mockResolvedValue({ data: { contact: CONTACT_PROVIDER } });
  get.mockReset();
  get.mockResolvedValue({
    data: { leads: [], orders: [], activities: [], demandas: [], fatos: [], historico: [] },
  });
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("contact card — the type selector (issue 3005, slice 1)", () => {
  it("opens with the COLUMN type, not the default", async () => {
    involve(<EditContactDialog contact={CONTACT_PROVIDER} open onOpenChange={vi.fn()} />);



    const trigger = await screen.findByRole("combobox", { name: "Contact type" });
    expect(trigger).toHaveTextContent("Supplier");
  });

  it("changing to Supplier and saving persists the type in PATCH", async () => {
    const user = userEvent.setup({ delay: null });
    involve(<EditContactDialog contact={CONTACT_CUSTOMER} open onOpenChange={vi.fn()} />);


    const trigger = await screen.findByRole("combobox", { name: "Contact type" });
    expect(trigger).toHaveTextContent("Client");

    await user.click(trigger);
    await user.click(await screen.findByRole("option", { name: "Supplier" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(patch).toHaveBeenCalled());

    expect(patch.mock.calls.at(-1)?.[0]).toBe(`/api/v1/contacts/${CONTACT_ID}`);
    expect(bodyPatch().contact_type).toBe("fornecedor");
  });

  it("saving without touching the selector keeps the customer (the default does not become a supplier)", async () => {
    const user = userEvent.setup({ delay: null });
    involve(<EditContactDialog contact={CONTACT_CUSTOMER} open onOpenChange={vi.fn()} />);

    await screen.findByRole("combobox", { name: "Contact type" });
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(patch).toHaveBeenCalled());
    expect(bodyPatch().contact_type).toBe("cliente");
  });
});


function conversationWith(type: string) {
  return {
    id: "cv-3005",
    organization_id: "org-1",
    contact_id: CONTACT_ID,
    tags: [],
    contacts: {
      id: CONTACT_ID,
      display_name: "Operadora Sul",
      name: null,
      phone_number: "5511999",
      tags: [],
      contact_type: type,
    },
  } as unknown as React.ComponentProps<typeof CRMSidePanel>["conversation"];
}

describe("conversation panel — the seal of sorts (issue 3005, slice 1)", () => {
  it("shows 'Supplier' for whom the column marks as supplier", async () => {
    involve(<CRMSidePanel conversation={conversationWith("fornecedor")} />);

    expect(await screen.findByText("Supplier")).toBeTruthy();
  });

  it("does not stamp 'customer' on every conversation — the pattern does not have a stamp", async () => {
    involve(<CRMSidePanel conversation={conversationWith("cliente")} />);



    expect(await screen.findByText("Operadora Sul")).toBeTruthy();
    expect(screen.queryByText("Supplier")).toBeNull();
  });
});
