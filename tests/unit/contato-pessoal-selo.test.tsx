import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { ContactsTable } from "@/components/contacts/ContactsTable";
import type { Contact } from "@/lib/types/contacts";

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => null,
  useAuth: () => ({ user: { id: "u-1", support: null }, activeOrg: null }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useLocaleDeData: () => undefined }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));


vi.mock("next/link", () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock("@/hooks/contacts/useDeleteContact", () => ({
  useDeleteContact: () => ({ mutateAsync: vi.fn(), isPending: false }),
  mensagemDeBloqueioPorVinculo: () => null,
}));

function contact(personal: boolean, tags: string[]): Contact {
  return {
    id: personal ? "ct-pessoal" : "ct-livre",
    organization_id: "org-1",
    name: null,
    display_name: personal ? "Mãe" : "Client",
    email: null,
    email_normalized: null,
    phone_number: "+5511999999999",
    cpf_available: false,
    birthdate: null,
    is_blocked: false,
    blocked_reason: null,
    is_personal: personal,
    is_anonymized: false,
    anonymized_at: null,
    is_merged_into: null,
    merged_at: null,
    consent: {},
    tags,
    source: "manual",
    source_metadata: {},
    custom_fields: {},
    created_at: "2026-10-01T00:00:00.000Z",
    updated_at: "2026-10-01T00:00:00.000Z",
    last_activity_at: null,
    first_service_at: null,
    ai_opt_out: false,
  };
}

function table(contacts: Contact[]) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ui: ReactNode = (
    <QueryClientProvider client={qc}>
      <ContactsTable contacts={contacts} orderBy="last_activity_at" orderDir="desc" onSort={() => {}} />
    </QueryClientProvider>
  );
  return render(ui);
}

describe("Personal seal is column (criterion 5)", () => {
  it("personnel with tags: Personal badge visible, Active missing", () => {
    const { unmount } = table([contact(true, ["vip"])]);
    expect(screen.getByText("Personal")).toBeTruthy();
    expect(screen.queryByText("Active")).toBeNull();

    expect(screen.getByText("vip")).toBeTruthy();
    unmount();
  });

  it("edit the labels (add everything up): the seal stays", () => {
    const { unmount, rerender } = table([contact(true, ["vip"])]);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    rerender(
      <QueryClientProvider client={qc}>
        <ContactsTable
          contacts={[contact(true, [])]}
          orderBy="last_activity_at"
          orderDir="desc"
          onSort={() => {}}
        />
      </QueryClientProvider>,
    );
    expect(screen.getByText("Personal")).toBeTruthy();
    expect(screen.queryByText("Active")).toBeNull();
    unmount();
  });

  it("normal contact: Active visible, Staff absent", () => {
    const { unmount } = table([contact(false, [])]);
    expect(screen.getByText("Active")).toBeTruthy();
    expect(screen.queryByText("Personal")).toBeNull();
    unmount();
  });
});
