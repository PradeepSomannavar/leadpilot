import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type * as CanaisModule from "@/hooks/channels/useChannelSessions";
import type { ChannelSession } from "@/hooks/channels/useChannelSessions";

const getMock = vi.fn();
const postMock = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (...a: unknown[]) => getMock(...a),
    post: (...a: unknown[]) => postMock(...a),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

vi.mock("@/hooks/channels/usePacingKnobs", () => ({ usePacingKnobs: () => ({ data: { items: [] } }) }));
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

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function channel(id: string, over: Partial<ChannelSession> = {}): ChannelSession {
  return {
    id,
    waha_session_name: `org_1111_${id.slice(0, 3)}`,
    display_name: `Número ${id.slice(0, 1).toUpperCase()}`,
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


let visibility: DocumentVisibilityState = "visible";

function setVisibility(value: DocumentVisibilityState) {
  visibility = value;
  document.dispatchEvent(new Event("visibilitychange"));
}

let qc: QueryClient;

function wrap(ui: React.ReactNode) {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{ui}</QueryClientProvider>;
}

function queriesOfSession(): number {
  return getMock.mock.calls.filter(([url]) => url === `/api/v1/channel-sessions/${A}`).length;
}

const esvaziar = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
};

beforeEach(() => {
  vi.useFakeTimers();
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => visibility,
  });
  getMock.mockReset();
  postMock.mockReset();
  getMock.mockResolvedValue({ data: { status: "SCAN_QR_CODE" } });
  postMock.mockResolvedValue({ data: {} });
  listing.data = [channel(A)];
  listing.isLoading = false;
  listing.isError = false;
  listing.schemaOutdated = false;
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.restoreAllMocks();
});

describe("pairing does not ask status with tab hidden (refs #2821)", () => {
  it("tab visible: 3s refetch continues; hidden flap: it stops; on the way back: run again", async () => {


    render(wrap(<ConnectionsClient wahaConfigured />));
    await esvaziar();
    await esvaziar();


    fireEvent.click(screen.getByRole("button", { name: /^Reconnect/ }));
    await esvaziar();
    await esvaziar();
    expect(
      screen.getByText(
        "Choose QR Code or pairing code and confirm in WhatsApp on your phone.",
      ),
    ).toBeInTheDocument();

    const base = queriesOfSession();
    expect(base, "o diálogo deveria ter consultado o status ao abrir").toBeGreaterThan(0);


    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(queriesOfSession()).toBeGreaterThan(base);


    await act(async () => setVisibility("hidden"));
    const withTabOculta = queriesOfSession();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000);
    });
    expect(queriesOfSession(), "a aba oculta voltou a consultar o transporte").toBe(withTabOculta);


    await act(async () => setVisibility("visible"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(queriesOfSession()).toBeGreaterThan(withTabOculta);
  });
});
