import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getMock = vi.hoisted(() => vi.fn());
const postMock = vi.hoisted(() => vi.fn());
const pushMock = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
const canMock = vi.hoisted(() => vi.fn(() => true));
const toastInfo = vi.hoisted(() => vi.fn());
const showApiErrorMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: getMock,
    post: postMock,
    put: vi.fn(),
    patch: vi.fn(),
    del: vi.fn(),
    delete: vi.fn(),
  },
}));
vi.mock("sonner", () => ({
  toast: { error: toastError, success: vi.fn(), info: toastInfo },
}));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: showApiErrorMock }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  usePermission: () => canMock(),
  useAuth: () => ({ user: { id: "eu" } }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, replace: vi.fn(), refresh: vi.fn() }),
}));

import type { ChannelSession } from "@/hooks/channels/useChannelSessions";
import { StartConversationButton } from "@/components/inbox/DashboardStartConversation";
import { ApiError } from "@/lib/api/types";

const fetchMock = vi.fn();


function channel(overrides: Partial<ChannelSession> & { id: string }): ChannelSession {
  return {
    provider: "waha",
    waha_session_name: `sessao-${overrides.id}`,
    display_name: null,
    phone_number: null,
    status: "WORKING",
    status_reason: null,
    last_health_check_at: null,
    last_status_change_at: null,
    daily_message_limit: 0,
    is_warmup_complete: true,
    metadata: {},
    created_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}


function contact(overrides: {
  id: string;
  phone_number?: string | null;
  name?: string | null;
  display_name?: string | null;
  address_book_name?: string | null;
}) {
  return {
    id: overrides.id,
    name: overrides.name ?? null,
    display_name: overrides.display_name ?? null,
    address_book_name: overrides.address_book_name ?? null,
    phone_number: overrides.phone_number ?? null,
    email: null,
    is_anonymized: false,
    created_at: "2026-01-01T00:00:00.000Z",
  };
}


function readChannelsAnd(channels: ChannelSession[], contacts: ReturnType<typeof contact>[]) {
  getMock.mockImplementation(async (path: string) => {
    if (path.startsWith("/api/v1/channel-sessions")) return { data: channels };
    if (path.startsWith("/api/v1/contacts")) return { data: contacts, meta: {} };
    if (path.startsWith("/api/v1/message-templates")) return { data: [] };
    return { data: [] };
  });
}

function build() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <StartConversationButton />
    </QueryClientProvider>,
  );
}


async function openWithPhone(phone: string) {
  build();
  fireEvent.click(screen.getByRole("button", { name: "Start conversation" }));
  const field = await screen.findByLabelText("For whom");
  fireEvent.change(field, { target: { value: phone } });
  return field;
}

function bodyPost(index = 0): Record<string, unknown> {
  const init = fetchMock.mock.calls[index]?.[1] as RequestInit | undefined;
  return JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
}

function clicksDoPost(): Array<[string, unknown]> {
  return postMock.mock.calls as unknown as Array<[string, unknown]>;
}

beforeEach(() => {
  getMock.mockReset();
  postMock.mockReset();
  pushMock.mockReset();
  toastError.mockReset();
  toastInfo.mockReset();
  showApiErrorMock.mockReset();
  canMock.mockReset();
  canMock.mockReturnValue(true);
  fetchMock.mockReset();
  postMock.mockResolvedValue({ data: {} });
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () => ({ data: { conversation_id: "conv-9" } }),
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Start conversation panel in Inbox (#2813)", () => {
  it("step 1: new phone in Brazilian format becomes E.164, creates the contact and opens the conversation", async () => {
    readChannelsAnd([channel({ id: "canal-numero", display_name: "Peças", phone_number: "+5511999990001" })], []);

    await openWithPhone("(11) 99999-0001");


    expect(screen.getByText(/New contact/)).toHaveTextContent("+5511999990001");

    fireEvent.click(screen.getByRole("button", { name: "Create conversation" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(bodyPost()).toEqual({
      phone_number: "+5511999990001",
      channel_session_id: "canal-numero",
    });
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/app/inbox?id=conv-9"));
    expect(toastError).not.toHaveBeenCalled();
  });

  it("step 2: phone number that already belongs to a contact REUSE the form — send contact_id and not phone_number", async () => {
    readChannelsAnd(
      [channel({ id: "canal-numero", display_name: "Peças", phone_number: "+5511999990001" })],
      [contact({ id: "contato-ana", name: "Ana Souza", phone_number: "+5511999990001" })],
    );

    await openWithPhone("(11) 99999-0001");


    await waitFor(() => expect(screen.getByText(/Existing contact/)).toHaveTextContent("Ana Souza"));

    fireEvent.click(screen.getByRole("button", { name: "Create conversation" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(bodyPost()).toEqual({
      contact_id: "contato-ana",
      channel_session_id: "canal-numero",
    });
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/app/inbox?id=conv-9"));
  });

  it("step 3: two connected numbers ask for a choice, and the social channel is not an option", async () => {
    readChannelsAnd(
      [
        channel({ id: "canal-pecas", display_name: "Peças", phone_number: "+5511999990001" }),
        channel({ id: "canal-vendas", display_name: "Sales", phone_number: "+5511999990002" }),
        channel({ id: "canal-social", display_name: "Instagram", provider: "zernio_social" }),
      ],
      [],
    );

    await openWithPhone("(11) 99999-0001");
    fireEvent.click(screen.getByRole("button", { name: "Create conversation" }));


    const titulo = await screen.findByText("Choose the channel to start the conversation");
    const selector = titulo.closest('[role="dialog"]') as HTMLElement;
    expect(fetchMock).not.toHaveBeenCalled();

    expect(within(selector).queryByRole("radio", { name: /Instagram/ })).toBeNull();
    expect(within(selector).getAllByRole("radio")).toHaveLength(2);

    fireEvent.click(within(selector).getByRole("radio", { name: /Sales/ }));
    fireEvent.click(within(selector).getByRole("button", { name: "Start conversation" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(bodyPost()).toEqual({
      phone_number: "+5511999990001",
      channel_session_id: "canal-vendas",
    });
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/app/inbox?id=conv-9"));
  });

  it("step 4: AI doesn't take over — the conversation is attributed to whoever started it before the message went out", async () => {
    readChannelsAnd([channel({ id: "canal-numero", display_name: "Peças", phone_number: "+5511999990001" })], []);

    await openWithPhone("(11) 99999-0001");
    fireEvent.change(screen.getByLabelText("First message"), {
      target: { value: "Bom dia! Podemos falar?" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create conversation" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));


    await waitFor(() =>
      expect(clicksDoPost()[0]).toEqual([
        "/api/v1/conversations/conv-9/claim",
        { expected_assignee: null },
      ]),
    );

    await waitFor(() =>
      expect(clicksDoPost()[1]).toEqual([
        "/api/v1/messages",
        { conversation_id: "conv-9", body: "Bom dia! Podemos falar?" },
      ]),
    );
    expect(clicksDoPost()).toHaveLength(2);
    expect(pushMock).toHaveBeenCalledWith("/app/inbox?id=conv-9");
  });

  it("claim refused for a reason other than 409: the first message does NOT come out and the error appears", async () => {
    readChannelsAnd([channel({ id: "canal-numero", display_name: "Peças", phone_number: "+5511999990001" })], []);
    const refusal = new ApiError(500, "internal_error", undefined, "req-1");
    postMock.mockImplementation(async (path: string) => {
      if (path.endsWith("/claim")) throw refusal;
      return { data: {} };
    });

    await openWithPhone("(11) 99999-0001");
    fireEvent.change(screen.getByLabelText("First message"), { target: { value: "Oi" } });
    fireEvent.click(screen.getByRole("button", { name: "Create conversation" }));

    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/app/inbox?id=conv-9"));
    expect(showApiErrorMock).toHaveBeenCalledWith(refusal);
    expect(clicksDoPost().map(([path]) => path)).toEqual(["/api/v1/conversations/conv-9/claim"]);
  });

  it("409 with conversation from ANOTHER attendant: the first message does not go out and the owner is named", async () => {
    readChannelsAnd([channel({ id: "canal-numero", display_name: "Peças", phone_number: "+5511999990001" })], []);
    const conflict = new ApiError(409, "state_conflict", undefined, "req-2");
    postMock.mockImplementation(async (path: string) => {
      if (path.endsWith("/claim")) throw conflict;
      return { data: {} };
    });
    const readingOfChannels = getMock.getMockImplementation();
    getMock.mockImplementation(async (path: string) => {
      if (path === "/api/v1/conversations/conv-9") {
        return { data: { assigned_to_user_id: "outra", assigned_to_user_name: "Ana" } };
      }
      return readingOfChannels?.(path);
    });

    await openWithPhone("(11) 99999-0001");
    fireEvent.change(screen.getByLabelText("First message"), { target: { value: "Oi" } });
    fireEvent.click(screen.getByRole("button", { name: "Create conversation" }));

    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/app/inbox?id=conv-9"));
    expect(toastInfo).toHaveBeenCalledWith("The conversation on this number is with Ana.");
    expect(showApiErrorMock).not.toHaveBeenCalled();
    expect(clicksDoPost().map(([path]) => path)).toEqual(["/api/v1/conversations/conv-9/claim"]);
  });

  it("the model selector is born showing what it does, not an empty box", async () => {
    readChannelsAnd([channel({ id: "canal-numero", display_name: "Peças", phone_number: "+5511999990001" })], []);
    const reading = getMock.getMockImplementation();
    getMock.mockImplementation(async (path: string) => {
      if (path.startsWith("/api/v1/message-templates")) {
        return {
          data: [{ id: "m1", title: "Boas-vindas", body: "Hi!", shortcut: null, owner_user_id: null }],
        };
      }
      return reading?.(path);
    });

    await openWithPhone("(11) 99999-0001");



    const trigger = await screen.findByRole("combobox", { name: "Use a message template" });
    expect(trigger).toHaveTextContent("Use a message template");
  });

  it("those who cannot answer do not see the button", () => {
    canMock.mockReturnValue(false);
    readChannelsAnd([], []);
    build();

    expect(screen.queryByRole("button", { name: "Start conversation" })).toBeNull();
  });

  it("displays the phone book name (address_book_name) in contact search results", async () => {
    canMock.mockReturnValue(true);
    readChannelsAnd(
      [channel({ id: "canal-1", display_name: "Primary", phone_number: "+5511999990001" })],
      [
        contact({
          id: "contato-agenda",
          name: null,
          display_name: null,
          address_book_name: "Ana Souza (Agenda)",
          phone_number: "+5511999990002",
        }),
      ],
    );

    build();
    fireEvent.click(screen.getByRole("button", { name: "Start conversation" }));

    const field = await screen.findByPlaceholderText("Phone or contact name");
    fireEvent.change(field, { target: { value: "Ana Souza" } });


    const buttonContact = await screen.findByRole("button", { name: /Ana Souza \(Agenda\)/i });
    expect(buttonContact).toBeInTheDocument();
    expect(buttonContact).toHaveTextContent("Ana Souza (Agenda)");
    expect(buttonContact).toHaveTextContent("+5511999990002");
  });
});
