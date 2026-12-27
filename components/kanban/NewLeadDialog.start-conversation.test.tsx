import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Stage } from "@/lib/kanban/types";
import type { Lead } from "@/lib/types/leads";
import { DEFAULT_CHANNEL_PROVIDER } from "@/lib/channels";
import { NewLeadDialog } from "@/components/kanban/NewLeadDialog";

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
  useActiveOrg: () => ({ currency: "BRL", country: null, role: "agent", orgId: "org-1" }),
  useAuth: () => ({ user: { id: "usuario-eu" } }),
}));
vi.mock("sonner", () => ({ toast: toastMock }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: showApiErrorMock }));

const PIPELINE = "11111111-1111-4111-8111-111111111111";
const STAGELocal = "22222222-2222-4222-8222-222222222222";
const CONTACT = "33333333-3333-4333-8333-333333333333";

const STAGE: Stage = {
  id: STAGELocal,
  organization_id: "org-1",
  pipeline_id: PIPELINE,
  name: "New",
  slug: "novo",
  position: 0,
  color: null,
  is_won: false,
  is_lost: false,
  is_archived: false,
  expected_duration_hours: null,
};

const LEAD = {
  id: "44444444-4444-4444-8444-444444444444",
  organization_id: "org-1",
  pipeline_id: PIPELINE,
  stage_id: STAGELocal,
  contact_id: CONTACT,
  title: "Joana Prado",
  description: null,
  value_cents: null,
  currency: "BRL",
  status: "open",
  source: "manual",
  tags: [],
  custom_fields: {},
  created_at: "2026-09-14T10:00:00.000Z",
  updated_at: "2026-09-14T10:00:00.000Z",
} as unknown as Lead;

function response(bodyLocal: unknown, status = 200) {
  return new Response(JSON.stringify(bodyLocal), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function route(opts: { abertura?: () => Response; erroContato?: boolean; canais?: number } = {}) {
  const fetchMock = vi.fn(async (url: unknown, init?: RequestInit) => {
    const path = String(url);
    if (path.includes("/api/v1/contacts") && init?.method === "POST") {
      if (opts.erroContato)
        return response(
          { error: { code: "validation_failed", message: "Não foi possível criar o contato." } },
          422,
        );
      return response(
        {
          data: {
            contact: { id: CONTACT, name: "Joana Prado", phone_number: "+5511987654321" },
            action: "created",
          },
        },
        201,
      );
    }
    if (path.includes("/api/v1/channel-sessions"))
      return response({
        data: Array.from({ length: opts.canais ?? 0 }, (_, i) => ({
          id: `canal-${i + 1}`,
          display_name: `Channel ${i + 1}`,
          provider: DEFAULT_CHANNEL_PROVIDER,
          status: "WORKING",
          phone_number: `+551198765430${i}`,
          metadata: {},
        })),
      });
    if (path.includes("/api/v1/leads")) return response({ data: LEAD }, 201);
    if (path.includes("/open-with-contact")) {
      return opts.abertura ? opts.abertura() : response({ data: { conversation_id: "conv-7" } });
    }
    if (path.endsWith("/claim")) return response({ data: {} });
    return response({ data: [] });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function paths(fetchMock: ReturnType<typeof route>): string[] {
  return fetchMock.mock.calls
    .map(([url]) => String(url))
    .filter(
      (c) =>
        c.includes("/api/v1/leads") || c.includes("/open-with-contact") || c.endsWith("/claim"),
    );
}

function bodyOf(fetchMock: ReturnType<typeof route>, excerpt: string): Record<string, unknown> {
  const call = fetchMock.mock.calls.find(([url]) => String(url).includes(excerpt)) as
    [unknown, RequestInit?] | undefined;
  return JSON.parse(String(call?.[1]?.body ?? "{}")) as Record<string, unknown>;
}

function mount(props: { contactId?: string | null } = {}) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  function Parent() {
    const [openLocal, setOpen] = useState(true);
    return (
      <NewLeadDialog
        open={openLocal}
        onOpenChange={setOpen}
        pipelineId={PIPELINE}
        stages={[STAGE]}
        leads={[]}
        {...props}
      />
    );
  }
  const ui: ReactNode = <Parent />;
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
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

describe("NewLeadDialog · save and start conversation (#3483)", () => {
  it.each([1, 2])(
    "Nested registration returns the contact without losing the deal; only the saved parent opens the conversation (%i channel(s))",
    async (channels) => {
      const fetchMock = route({ canais: channels });
      const user = userEvent.setup();
      mount();
      await user.type(screen.getByLabelText("Title"), "Negócio ainda em edição");
      await user.type(screen.getByLabelText("Description"), "Condição combinada com o cliente");
      await user.type(screen.getByLabelText(/^Value \(/), "123,45");
      await user.click(screen.getByRole("button", { name: "Create contact" }));
      const registration = screen.getByRole("dialog", { name: "New contact" });
      expect(
        within(registration).queryByRole("button", { name: "Save and start conversation" }),
      ).not.toBeInTheDocument();
      await user.type(within(registration).getByLabelText(/Phone/i), "+5511987654321");
      await user.click(
        within(registration).getByRole("button", { name: "Create contact" }),
      );
      await waitFor(() =>
        expect(
          fetchMock.mock.calls.filter(
            ([url, init]) => String(url).includes("/api/v1/contacts") && init?.method === "POST",
          ),
        ).toHaveLength(1),
      );
      expect(
        fetchMock.mock.calls
          .filter(([, init]) => init?.method === "POST")
          .map(([url]) => String(url)),
      ).toEqual(["/api/v1/contacts"]);
      await screen.findByText("Joana Prado");
      expect(screen.queryByRole("dialog", { name: "New contact" })).not.toBeInTheDocument();
      expect(screen.getByLabelText("Title")).toHaveValue("Negócio ainda em edição");
      expect(screen.getByLabelText("Description")).toHaveValue("Condição combinada com o cliente");
      expect(screen.getByLabelText(/^Value \(/)).toHaveValue("123,45");
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/api/v1/leads"))).toBe(
        false,
      );
      expect(pushMock).not.toHaveBeenCalled();
      expect(paths(fetchMock)).toEqual([]);
      await user.click(screen.getByRole("button", { name: "Save and start conversation" }));
      if (channels === 2) {
        const selector = await screen.findByRole("dialog", {
          name: "Choose the channel to start the conversation",
        });
        expect(
          fetchMock.mock.calls.some(([url]) => String(url).includes("/open-with-contact")),
        ).toBe(false);
        await user.click(within(selector).getByRole("radio", { name: /Channel 2/ }));
        await user.click(
          within(selector).getByRole("button", { name: "Start conversation" }),
        );
      }
      await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/app/inbox?id=conv-7"));
      expect(
        fetchMock.mock.calls
          .filter(([, init]) => init?.method === "POST")
          .map(([url]) => String(url)),
      ).toEqual([
        "/api/v1/contacts",
        "/api/v1/leads",
        "/api/v1/conversations/open-with-contact",
        "/api/v1/conversations/conv-7/claim",
      ]);
      expect(bodyOf(fetchMock, "/api/v1/leads")).toMatchObject({
        title: "Negócio ainda em edição",
        description: "Condição combinada com o cliente",
        value_cents: 12345,
        contact_id: CONTACT,
      });
      expect(bodyOf(fetchMock, "/open-with-contact")).toMatchObject({
        contact_id: CONTACT,
        channel_session_id: `canal-${channels}`,
      });
    },
  );

  it("Contact rejection preserves both forms without saving or opening the deal", async () => {
    const fetchMock = route({ erroContato: true });
    const user = userEvent.setup();
    mount();
    await user.type(screen.getByLabelText("Title"), "Negócio ainda em edição");
    await user.click(screen.getByRole("button", { name: "Create contact" }));
    const registrationLocal = screen.getByRole("dialog", { name: "New contact" });
    await user.type(within(registrationLocal).getByLabelText(/Phone/i), "+5511987654321");
    await user.click(within(registrationLocal).getByRole("button", { name: "Create contact" }));
    await waitFor(() => expect(showApiErrorMock).toHaveBeenCalled());
    expect(
      fetchMock.mock.calls
        .filter(([, init]) => init?.method === "POST")
        .map(([url]) => String(url)),
    ).toEqual(["/api/v1/contacts"]);
    expect(screen.getByRole("dialog", { name: "New contact" })).toBeVisible();
    expect(within(registrationLocal).getByLabelText(/Phone/i)).toHaveValue("+5511987654321");
    expect(paths(fetchMock)).toEqual([]);
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("⭐ Creates the deal, opens the contact conversation, takes over and navigates to Inbox", async () => {
    const fetchMock = route();
    const user = userEvent.setup();
    mount({ contactId: CONTACT });

    await user.type(screen.getByLabelText("Title"), "Joana Prado");
    await user.click(screen.getByRole("button", { name: "Save and start conversation" }));

    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/app/inbox?id=conv-7"));

    expect(paths(fetchMock)).toEqual([
      "/api/v1/leads",
      "/api/v1/conversations/open-with-contact",
      "/api/v1/conversations/conv-7/claim",
    ]);
    expect(bodyOf(fetchMock, "/open-with-contact")).toMatchObject({ contact_id: CONTACT });
    expect(bodyOf(fetchMock, "/claim")).toEqual({ expected_assignee: null });
  });

  it("Ordinary create-deal still opens no conversation", async () => {
    const fetchMock = route();
    const user = userEvent.setup();
    mount({ contactId: CONTACT });

    await user.type(screen.getByLabelText("Title"), "Joana Prado");
    await user.click(screen.getByRole("button", { name: "Create deal" }));

    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("Deal created"));
    expect(paths(fetchMock)).toEqual(["/api/v1/leads"]);
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("A deal without a contact does not offer the action and explains why", () => {
    route();
    mount();

    const button = screen.getByRole("button", { name: "Save and start conversation" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("title", "Choose a contact to open the conversation.");
  });

  it("Server rejection for a missing role appears and does NOT navigate", async () => {
    route({
      abertura: () => response({ error: { code: "forbidden", message: "Sem permissão." } }, 403),
    });
    const user = userEvent.setup();
    mount({ contactId: CONTACT });

    await user.type(screen.getByLabelText("Title"), "Joana Prado");
    await user.click(screen.getByRole("button", { name: "Save and start conversation" }));

    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith("Sem permissão."));
    expect(toastMock.success).toHaveBeenCalledWith("Deal created");
    expect(pushMock).not.toHaveBeenCalled();
  });
});
