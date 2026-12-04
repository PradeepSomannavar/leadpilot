import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CreateContactResult } from "@/app/api/v1/contacts/_handler";
import type { ApiSuccess } from "@/lib/api/wrappers";
import type { Contact } from "@/lib/types/contacts";
import { DEFAULT_CHANNEL_PROVIDER } from "@/lib/channels";
import { NewContactDialog } from "@/components/contacts/NewContactDialog";
import { VinculoDaMarcacao } from "@/components/agenda/VinculoDaMarcacao";
import { ContactsListClient } from "@/app/app/contacts/_client";

const pushMock = vi.hoisted(() => vi.fn());
const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
}));
const showApiErrorMock = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => ({ currency: "BRL", country: null }),
  useAuth: () => ({ user: { id: "usuario-eu" } }),
  usePermission: () => true,
}));
vi.mock("sonner", () => ({ toast: toastMock }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: showApiErrorMock }));

const CONTACT = {
  id: "ct-77",
  organization_id: "org-1",
  name: "Joana Prado",
  display_name: null,
  email: null,
  email_normalized: null,
  phone_number: "+5511987654321",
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
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

function response(bodyLocal: unknown, status = 200) {
  return new Response(JSON.stringify(bodyLocal), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function route(
  opts: {
    abertura?: () => Response;
    claim?: () => Response;
    contato?: Contact;
    canais?: number;
    erroContato?: boolean;
  } = {},
) {
  const fetchMock = vi.fn(async (url: unknown, init?: RequestInit) => {
    const path = String(url);
    if (path.includes("/api/v1/contact-tags")) return response({ data: [] });
    if (path.includes("/api/v1/agenda/vinculos"))
      return response({ data: { contacts: [], conversations: [] } });
    if (path.includes("/api/v1/channel-sessions"))
      return response({
        data: Array.from({ length: opts.canais ?? 0 }, (_, i) => ({
          id: `canal-${i + 1}`,
          display_name: `Canal ${i + 1}`,
          provider: DEFAULT_CHANNEL_PROVIDER,
          status: "WORKING",
          phone_number: `+551198765430${i}`,
          metadata: {},
        })),
      });
    if (path.includes("/api/v1/contacts")) {
      if (init?.method !== "POST") return response({ data: [], meta: { has_more: false } });
      if (opts.erroContato) {
        return response({ error: { code: "validation_error", message: "Contato recusado." } }, 422);
      }
      return response(
        opts.contato
          ? ({ data: { contact: opts.contato, action: "created" } } as unknown)
          : BODY_OF_ROUTE,
        201,
      );
    }
    if (path.includes("/open-with-contact")) {
      return opts.abertura ? opts.abertura() : response({ data: { conversation_id: "conv-1" } });
    }
    if (path.endsWith("/claim")) return opts.claim ? opts.claim() : response({ data: {} });
    return response({ data: [] });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function paths(fetchMock: ReturnType<typeof route>): string[] {
  return fetchMock.mock.calls
    .filter(([, init]) => init?.method === "POST")
    .map(([url]) => String(url))
    .filter(
      (c) =>
        c.includes("/api/v1/contacts") || c.includes("/open-with-contact") || c.endsWith("/claim"),
    )
    .map((c) => c.replace("http://localhost", ""));
}

function bodyOf(fetchMock: ReturnType<typeof route>, suffix: string): Record<string, unknown> {
  const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith(suffix)) as
    [unknown, RequestInit?] | undefined;
  return JSON.parse(String(call?.[1]?.body ?? "{}")) as Record<string, unknown>;
}

beforeEach(() => {
  pushMock.mockReset();
  showApiErrorMock.mockReset();
  Object.values(toastMock).forEach((f) => f.mockReset());
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("NewContactDialog · save and start conversation (#3483)", () => {
  it("The real list closes registration and keeps continuation until the conversation opens", async () => {
    const fetchMock = route({ canais: 1 });
    const user = userEvent.setup();
    wrap(<ContactsListClient />);
    await user.click(screen.getByRole("button", { name: "New contact" }));
    const registration = screen.getByRole("dialog", { name: "New contact" });
    await user.type(within(registration).getByLabelText(/Phone/i), "+5511987654321");
    await user.click(within(registration).getByRole("button", { name: "Save and start conversation" }));
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/app/inbox?id=conv-1"));
    expect(screen.queryByRole("dialog", { name: "New contact" })).not.toBeInTheDocument();
    expect(paths(fetchMock)).toEqual([
      "/api/v1/contacts",
      "/api/v1/conversations/open-with-contact",
      "/api/v1/conversations/conv-1/claim",
    ]);
  });

  it("The real list CTA respects invalid CPF and proceeds after correction", async () => {
    const fetchMock = route({ canais: 1 });
    const user = userEvent.setup();
    wrap(<ContactsListClient />);
    await user.click(screen.getByRole("button", { name: "New contact" }));
    const registrationLocal = screen.getByRole("dialog", { name: "New contact" });
    await user.type(within(registrationLocal).getByLabelText(/Phone/i), "+5511987654321");
    const cpf = within(registrationLocal).getByLabelText(/CPF/i);
    await user.type(cpf, "123.456.789-00");
    await user.click(within(registrationLocal).getByRole("button", { name: "Save and start conversation" }));
    expect(await within(registrationLocal).findByRole("alert")).toHaveTextContent("invalid CPF");
    expect(cpf).toHaveAttribute("aria-invalid", "true");
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(0);
    expect(pushMock).not.toHaveBeenCalled();

    await user.clear(cpf);
    await user.type(cpf, "529.982.247-25");
    await user.tab();
    await waitFor(() => expect(within(registrationLocal).queryByRole("alert")).not.toBeInTheDocument());
    await user.click(within(registrationLocal).getByRole("button", { name: "Save and start conversation" }));
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/app/inbox?id=conv-1"));
    expect(paths(fetchMock)).toEqual([
      "/api/v1/contacts",
      "/api/v1/conversations/open-with-contact",
      "/api/v1/conversations/conv-1/claim",
    ]);
    expect(bodyOf(fetchMock, "/api/v1/contacts")).toMatchObject({ cpf: "529.982.247-25" });
  });

  it.each([1, 2])(
    "Standalone registration preserves the callback shortcut with %i channel(s)",
    async (channels) => {
      const fetchMock = route({ canais: channels });
      const created = vi.fn();
      const user = userEvent.setup();
      wrap(
        <NewContactDialog
          open
          onOpenChange={vi.fn()}
          onCriado={created}
          nomeInicial="Joana Prado"
        />,
      );
      await user.type(screen.getByLabelText(/Phone/i), "+5511987654321");
      await user.click(screen.getByRole("button", { name: "Save and start conversation" }));
      if (channels === 2) {
        const selector = await screen.findByRole("dialog", {
          name: "Choose the channel to start the conversation",
        });
        expect(
          fetchMock.mock.calls.some(([url]) => String(url).includes("/open-with-contact")),
        ).toBe(false);
        await user.click(within(selector).getByRole("radio", { name: /Canal 2/ }));
        await user.click(
          within(selector).getByRole("button", { name: "Start conversation" }),
        );
      }
      await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/app/inbox?id=conv-1"));
      expect(created).toHaveBeenCalledWith(CONTACT);
      expect(bodyOf(fetchMock, "/open-with-contact")).toMatchObject({
        contact_id: "ct-77",
        channel_session_id: `canal-${channels}`,
      });
    },
  );

  it("Calendar registration returns the contact without leaving scheduling", async () => {
    const fetchMock = route();
    const changed = vi.fn();
    const user = userEvent.setup();
    wrap(<VinculoDaMarcacao contactId="" conversationId="" onChange={changed} />);
    await user.type(screen.getByRole("combobox", { name: /Who will be attended to/ }), "Joana");
    await user.click(await screen.findByRole("button", { name: /Create/ }));
    const registrationLocal2 = screen.getByRole("dialog", { name: "New contact" });
    expect(
      within(registrationLocal2).queryByRole("button", { name: "Save and start conversation" }),
    ).not.toBeInTheDocument();
    await user.type(within(registrationLocal2).getByLabelText(/Phone/i), "+5511987654321");
    await user.click(within(registrationLocal2).getByRole("button", { name: "Create contact" }));
    await waitFor(() => expect(changed).toHaveBeenCalledWith("ct-77", ""));
    expect(paths(fetchMock)).toEqual(["/api/v1/contacts"]);
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("Contact rejection preserves calendar search without confirming the link", async () => {
    const fetchMock = route({ erroContato: true });
    const changedLocal = vi.fn();
    const user = userEvent.setup();
    wrap(<VinculoDaMarcacao contactId="" conversationId="" onChange={changedLocal} />);
    const search = screen.getByRole("combobox", { name: /Who will be attended to/ });
    await user.type(search, "Joana");
    await user.click(await screen.findByRole("button", { name: /Create/ }));
    const registrationLocal3 = screen.getByRole("dialog", { name: "New contact" });
    await user.type(within(registrationLocal3).getByLabelText(/Phone/i), "+5511987654321");
    await user.click(within(registrationLocal3).getByRole("button", { name: "Create contact" }));
    await waitFor(() => expect(showApiErrorMock).toHaveBeenCalled());
    expect(registrationLocal3).toBeVisible();
    expect(within(registrationLocal3).getByLabelText(/Phone/i)).toHaveValue("+5511987654321");
    expect(search).toHaveValue("Joana");
    expect(changedLocal).not.toHaveBeenCalled();
    expect(paths(fetchMock)).toEqual(["/api/v1/contacts"]);
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("⭐ Creates the contact, opens its conversation, takes over and navigates to Inbox", async () => {
    const fetchMock = route();
    const user = userEvent.setup();
    wrap(<NewContactDialog open onOpenChange={vi.fn()} nomeInicial="Joana Prado" />);

    await user.type(screen.getByLabelText(/Phone/i), "+5511987654321");
    await user.click(screen.getByRole("button", { name: "Save and start conversation" }));

    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/app/inbox?id=conv-1"));

    expect(paths(fetchMock)).toEqual([
      "/api/v1/contacts",
      "/api/v1/conversations/open-with-contact",
      "/api/v1/conversations/conv-1/claim",
    ]);

    expect(bodyOf(fetchMock, "/open-with-contact")).toMatchObject({ contact_id: "ct-77" });
    expect(bodyOf(fetchMock, "/claim")).toEqual({ expected_assignee: null });
    expect(toastMock.success).toHaveBeenCalledWith("Contact created");
  });

  it("The ordinary create-contact button still opens no conversation", async () => {
    const fetchMock = route();
    const user = userEvent.setup();
    wrap(<NewContactDialog open onOpenChange={vi.fn()} nomeInicial="Joana Prado" />);

    await user.type(screen.getByLabelText(/Phone/i), "+5511987654321");
    await user.click(screen.getByRole("button", { name: "Create contact" }));

    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("Contact created"));
    expect(paths(fetchMock)).toEqual(["/api/v1/contacts"]);
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("Server rejection for a missing role appears and does NOT navigate", async () => {
    const fetchMock = route({
      abertura: () => response({ error: { code: "forbidden", message: "Sem permissão." } }, 403),
    });
    const user = userEvent.setup();
    wrap(<NewContactDialog open onOpenChange={vi.fn()} nomeInicial="Joana Prado" />);

    await user.type(screen.getByLabelText(/Phone/i), "+5511987654321");
    await user.click(screen.getByRole("button", { name: "Save and start conversation" }));

    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith("Sem permissão."));
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith("/claim"))).toBe(false);
    expect(pushMock).not.toHaveBeenCalled();
    expect(toastMock.success).toHaveBeenCalledWith("Contact created");
  });

  it("A contact saved without a phone opens no conversation and explains why", async () => {
    const withoutPhone = { ...CONTACT, phone_number: null } satisfies Contact;
    const fetchMock = route({ contato: withoutPhone });
    const user = userEvent.setup();
    wrap(<NewContactDialog open onOpenChange={vi.fn()} nomeInicial="Joana Prado" />);

    await user.type(screen.getByLabelText(/Email/i), "joana@exemplo.com");
    await user.click(screen.getByRole("button", { name: "Save and start conversation" }));

    await waitFor(() =>
      expect(toastMock.info).toHaveBeenCalledWith(
        "Contact saved. Add a phone to open the conversation.",
      ),
    );
    expect(paths(fetchMock)).toEqual(["/api/v1/contacts"]);
    expect(pushMock).not.toHaveBeenCalled();
  });
});
