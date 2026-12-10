import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import {
  CHANNEL_PROVIDER_META,
  CHANNEL_PROVIDER_WAHA,
  CHANNEL_PROVIDER_ZERNIO,
} from "@/lib/channels/capabilities";
import type * as CanaisModule from "@/hooks/channels/useChannelSessions";
import type { ChannelSession } from "@/hooks/channels/useChannelSessions";

const getMock = vi.fn();
const postMock = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (...a: unknown[]) => getMock(...a),
    post: (...a: unknown[]) => postMock(...a),
    delete: vi.fn(),
  },
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock("@/hooks/channels/usePacingKnobs", () => ({
  usePacingKnobs: () => ({ data: { items: [] } }),
}));

vi.mock("@/components/connections/AntiBanSheet", () => ({ AntiBanSheet: () => null }));

const listing: {
  data: ChannelSession[] | undefined;
  isLoading: boolean;
  isError: boolean;
  schemaOutdated: boolean;
} = { data: [], isLoading: false, isError: false, schemaOutdated: false };



vi.mock("@/hooks/channels/useChannelSessions", async (original) => {
  const real = await original<typeof CanaisModule>();
  return { ...real, useChannelSessions: () => listing };
});

import { ConnectionsClient } from "@/components/connections/ConnectionsClient";

const LABEL = "Official API";

function channel(over: Partial<ChannelSession> = {}): ChannelSession {
  return {
    id: "canal-1",
    provider: CHANNEL_PROVIDER_WAHA,
    waha_session_name: "org_1111_aaa",
    display_name: "Sales",
    phone_number: "5511999999999",
    status: "WORKING",
    status_reason: null,
    last_health_check_at: null,
    last_status_change_at: null,
    daily_message_limit: 250,
    is_warmup_complete: null,
    created_at: "2026-08-01T00:00:00Z",
    ...over,
  };
}


const official = channel({
  id: "oficial-1",
  provider: CHANNEL_PROVIDER_META,
  waha_session_name: null,
  display_name: "Atendimento oficial",
});

const byQr = channel({ id: "qr-1", display_name: "Sales" });

function wrap(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{ui}</QueryClientProvider>;
}

beforeEach(() => {
  getMock.mockReset();
  postMock.mockReset();
  listing.data = [official];
  listing.isLoading = false;
  listing.isError = false;
  listing.schemaOutdated = false;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("the official channel in the list of numbers", () => {
  it("brings the official API tag next to the name", () => {
    render(wrap(<ConnectionsClient wahaConfigured />));

    expect(screen.getByText("Atendimento oficial")).toBeInTheDocument();
    expect(screen.getByText(LABEL)).toBeInTheDocument();
  });

  it("the label does not replace the connection status — the two badges coexist", () => {
    render(wrap(<ConnectionsClient wahaConfigured />));

    expect(screen.getByText(LABEL)).toBeInTheDocument();
    expect(screen.getByText("Connected")).toBeInTheDocument();
  });

  it("the QR channel does not receive the tag", () => {
    listing.data = [byQr];

    render(wrap(<ConnectionsClient wahaConfigured />));

    expect(screen.getByText("Sales")).toBeInTheDocument();
    expect(screen.queryByText(LABEL)).not.toBeInTheDocument();
  });

  it("neither does the partner provider channel: there is only one official channel", () => {
    listing.data = [channel({ id: "parceiro-1", provider: CHANNEL_PROVIDER_ZERNIO, display_name: "Parceiro" })];

    render(wrap(<ConnectionsClient wahaConfigured />));

    expect(screen.getByText("Parceiro")).toBeInTheDocument();
    expect(screen.queryByText(LABEL)).not.toBeInTheDocument();
  });

  it("newly created QR number, without session name yet, does not become official", () => {


    listing.data = [
      channel({ id: "qr-novo", display_name: null, phone_number: null, waha_session_name: null, status: "STARTING" }),
    ];

    render(wrap(<ConnectionsClient wahaConfigured />));

    expect(screen.getByText("Unnamed number")).toBeInTheDocument();
    expect(screen.queryByText(LABEL)).not.toBeInTheDocument();
  });
});

describe("the list does not hide any channels", () => {
  it("shows the official and the QR number in the same list, with a single label", () => {
    listing.data = [official, byQr];

    render(wrap(<ConnectionsClient wahaConfigured />));

    expect(screen.getByText("Atendimento oficial")).toBeInTheDocument();
    expect(screen.getByText("Sales")).toBeInTheDocument();
    expect(screen.getAllByText(LABEL)).toHaveLength(1);
  });

  it("the official channel remains on the list even without the WhatsApp service configured", () => {


    listing.data = [official, byQr];

    render(wrap(<ConnectionsClient wahaConfigured={false} />));

    expect(screen.getByText("Atendimento oficial")).toBeInTheDocument();
    expect(screen.getByText(LABEL)).toBeInTheDocument();
  });
});
