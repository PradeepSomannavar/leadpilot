import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CreateContactResult } from "@/app/api/v1/contacts/_handler";
import type { ApiSuccess } from "@/lib/api/wrappers";
import type { Contact } from "@/lib/types/contacts";
import { NewContactDialog } from "@/components/contacts/NewContactDialog";

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => ({ currency: "BRL", country: null }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

const CONTACT = {
  id: "ct-77",
  organization_id: "org-1",
  name: "Joana Prado",
  display_name: null,
  email: null,
  email_normalized: null,
  phone_number: "+5511999998888",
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

function wrap(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: unknown) => {
      if (String(url).includes("/api/v1/contact-tags")) {
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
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

describe("NewContactDialog · onCriado", () => {
  it("Returns the CONTACT inside the envelope with a usable ID", async () => {
    const onCreated = vi.fn();
    const user = userEvent.setup();
    wrap(
      <NewContactDialog open onOpenChange={vi.fn()} nomeInicial="Joana Prado" onCriado={onCreated} />,
    );

    await user.type(screen.getByLabelText(/Phone/i), "+5511999998888");
    await user.click(screen.getByRole("button", { name: /Create contact/i }));

    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));

    const received = onCreated.mock.calls[0]?.[0] as Contact;
    expect(received.id).toBe("ct-77");
    expect(received.name).toBe("Joana Prado");
    expect(received).not.toHaveProperty("contact");
    expect(received).not.toHaveProperty("action");
  });

  it("Does not call onCriado when the route returns no contact", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ data: { action: "created" } }), {
            status: 201,
            headers: { "content-type": "application/json" },
          }),
      ),
    );
    const onCreatedLocal = vi.fn();
    const user = userEvent.setup();
    wrap(<NewContactDialog open onOpenChange={vi.fn()} onCriado={onCreatedLocal} />);

    await user.type(screen.getByLabelText(/Phone/i), "+5511999998888");
    await user.click(screen.getByRole("button", { name: /Create contact/i }));

    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    expect(onCreatedLocal).not.toHaveBeenCalled();
  });
});
