import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getMock = vi.hoisted(() => vi.fn());
const toOpenMock = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: getMock,
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    del: vi.fn(),
    delete: vi.fn(),
  },
}));
vi.mock("sonner", () => ({
  toast: { error: toastError, success: vi.fn(), info: vi.fn() },
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));

import type { ChannelSession } from "@/hooks/channels/useChannelSessions";
import { useNewConversationWithChannelChoice } from "@/components/channels/ChannelPickerForConversation";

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


function Panel() {
  const { iniciarConversa: startConversation, seletor: selector } = useNewConversationWithChannelChoice({
    aoAbrir: toOpenMock,
  });
  return (
    <div>
      <button
        type="button"
        onClick={() =>
          void startConversation({ contact_id: "contato-1", phone_number: "+5517999998888" })
        }
      >
        iniciar
      </button>
      {selector}
    </div>
  );
}

function build() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <Panel />
    </QueryClientProvider>,
  );
}

function bodyPost(): Record<string, unknown> {
  const init = fetchMock.mock.calls[0]?.[1] as RequestInit | undefined;
  return JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
}

beforeEach(() => {
  getMock.mockReset();
  toOpenMock.mockReset();
  toastError.mockReset();
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () => ({ data: { conversation_id: "conv-9" } }),
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Channel selector when starting a new conversation (#2382)", () => {
  it("two eligible channels: choose BEFORE creating, with name, number, type and status", async () => {
    getMock.mockResolvedValue({
      data: [
        channel({ id: "canal-pecas", display_name: "Peças", phone_number: "+5517999990001" }),
        channel({
          id: "canal-vendas",
          display_name: "Sales",
          phone_number: "+5517999990002",
          provider: "meta_cloud",
        }),
      ],
    });
    build();

    fireEvent.click(screen.getByRole("button", { name: "iniciar" }));

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Choose the channel to start the conversation");


    const pieces = screen.getByRole("radio", { name: /Peças/ });
    const sales = screen.getByRole("radio", { name: /Sales/ });
    expect(pieces).toBeInTheDocument();
    expect(sales).toBeInTheDocument();
    expect(screen.getByText("WAHA (QR Code)")).toBeInTheDocument();
    expect(screen.getByText("Meta Cloud API")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /999990001/ })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /999990002/ })).toBeInTheDocument();

    expect(screen.getAllByText("Connected")).toHaveLength(2);


    expect(fetchMock).not.toHaveBeenCalled();
    expect(toOpenMock).not.toHaveBeenCalled();

    fireEvent.click(sales);
    fireEvent.click(screen.getByRole("button", { name: "Start conversation" }));

    await waitFor(() => expect(toOpenMock).toHaveBeenCalledWith("conv-9"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(bodyPost()).toEqual({
      contact_id: "contato-1",
      phone_number: "+5517999998888",
      channel_session_id: "canal-vendas",
    });
    expect(toastError).not.toHaveBeenCalled();
  });

  it("a single eligible channel: go straight, with that channel already recorded", async () => {
    getMock.mockResolvedValue({
      data: [channel({ id: "canal-unico", display_name: "Peças", phone_number: "+5517999990001" })],
    });
    build();

    fireEvent.click(screen.getByRole("button", { name: "iniciar" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(bodyPost()).toEqual({
      contact_id: "contato-1",
      phone_number: "+5517999998888",
      channel_session_id: "canal-unico",
    });
    await waitFor(() => expect(toOpenMock).toHaveBeenCalledWith("conv-9"));
  });

  it("deactivated channel does not appear and the off-air channel appears without being able to be chosen", async () => {
    getMock.mockResolvedValue({
      data: [
        channel({ id: "canal-a", display_name: "Peças", phone_number: "+5517999990001" }),
        channel({
          id: "canal-b",
          display_name: "Sales",
          phone_number: "+5517999990002",
          provider: "meta_cloud",
        }),

        channel({
          id: "canal-desligado",
          display_name: "Peças antigo",
          phone_number: "+5517999990003",
          metadata: { disabled: true },
        }),

        channel({
          id: "canal-caido",
          display_name: "Vendas caído",
          phone_number: "+5517999990004",
          status: "FAILED",
        }),
      ],
    });
    build();

    fireEvent.click(screen.getByRole("button", { name: "iniciar" }));
    await screen.findByRole("dialog");

    expect(screen.queryByRole("radio", { name: /Peças antigo/ })).toBeNull();
    expect(screen.getAllByRole("radio")).toHaveLength(3);

    const caido = screen.getByRole("radio", { name: /Vendas caído/ });
    expect(caido).toBeDisabled();

    expect(caido.closest("label")).toHaveTextContent("Dropped");


    expect(screen.getByRole("radio", { name: /Peças/ })).not.toBeDisabled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("social media channel (without telephone) is not an option: go directly to the number", async () => {
    getMock.mockResolvedValue({
      data: [
        channel({ id: "canal-numero", display_name: "Peças", phone_number: "+5517999990001" }),
        channel({ id: "canal-social", display_name: "Instagram", provider: "zernio_social" }),
      ],
    });
    build();

    fireEvent.click(screen.getByRole("button", { name: "iniciar" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(bodyPost()).toEqual({
      contact_id: "contato-1",
      phone_number: "+5517999998888",
      channel_session_id: "canal-numero",
    });
    await waitFor(() => expect(toOpenMock).toHaveBeenCalledWith("conv-9"));
  });

  it("no eligible channels: stream does not crash — continues without choice", async () => {
    getMock.mockResolvedValue({


      data: [
        channel({
          id: "canal-caido",
          display_name: "Sales",
          phone_number: "+5517999990001",
          status: "STOPPED",
        }),
      ],
    });
    build();

    fireEvent.click(screen.getByRole("button", { name: "iniciar" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("dialog")).toBeNull();

    expect(bodyPost()).toEqual({
      contact_id: "contato-1",
      phone_number: "+5517999998888",
    });
    await waitFor(() => expect(toOpenMock).toHaveBeenCalledWith("conv-9"));
    expect(toastError).not.toHaveBeenCalled();
  });
});
