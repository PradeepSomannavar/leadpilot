import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type * as CanaisModule from "@/hooks/channels/useChannelSessions";
import type { ChannelSession } from "@/hooks/channels/useChannelSessions";

const getMock = vi.fn();
const postMock = vi.fn();
const patchMock = vi.fn();
const deleteMock = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (...a: unknown[]) => getMock(...a),
    post: (...a: unknown[]) => postMock(...a),
    patch: (...a: unknown[]) => patchMock(...a),
    delete: (...a: unknown[]) => deleteMock(...a),
  },
}));

const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock("sonner", () => ({
  toast: { success: (m: string) => toastSuccess(m), error: (m: string) => toastError(m) },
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

import { ConnectionsClient, frasesDoLoteDePausa } from "@/components/connections/ConnectionsClient";

type Result = Parameters<typeof frasesDoLoteDePausa>[0];

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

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

const batch = (about: Partial<Result> = {}): { data: Result } => ({
  data: {
    disabled: true,
    pedidos: 3,
    alterados: 3,
    jaEstavam: 0,
    arquivados: 0,
    falharam: [],
    ...about,
  },
});

let qc: QueryClient;
let invalidations: { mock: { calls: unknown[][] } };

function wrap(ui: React.ReactNode) {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{ui}</QueryClientProvider>;
}


function invalidationsList(): number {
  return invalidations.mock.calls.filter(
    ([op]) => (op as { queryKey?: string[] } | undefined)?.queryKey?.[0] === "channel-sessions",
  ).length;
}

beforeEach(() => {
  getMock.mockReset();
  postMock.mockReset();
  patchMock.mockReset();
  deleteMock.mockReset();
  toastSuccess.mockReset();
  toastError.mockReset();
  getMock.mockResolvedValue({ data: {} });
  listing.data = [channel(A), channel(B), channel(C)];
  listing.isLoading = false;
  listing.isError = false;
  listing.schemaOutdated = false;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Pause all / Resume all", () => {
  it("three linked channels: one click makes ONE order and the toast declares the account", async () => {
    patchMock.mockResolvedValue(batch());
    render(wrap(<ConnectionsClient wahaConfigured={false} />));
    invalidations = vi.spyOn(qc, "invalidateQueries");

    fireEvent.click(screen.getByRole("button", { name: "Pause all (3)" }));

    await waitFor(() =>
      expect(patchMock).toHaveBeenCalledWith("/api/v1/channel-sessions/disabled", {
        disabled: true,
        ids: [A, B, C],
      }),
    );

    expect(patchMock).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Done: 3 channels paused now."));
    expect(toastError).not.toHaveBeenCalled();

    await waitFor(() => expect(invalidationsList()).toBe(1));
    expect(invalidations).toHaveBeenCalledTimes(2);
  });

  it("backlog (server has already paused everything): 'Nothing changed', never 'Done'", async () => {


    patchMock.mockResolvedValue(batch({ alterados: 0, jaEstavam: 3 }));
    render(wrap(<ConnectionsClient wahaConfigured={false} />));
    invalidations = vi.spyOn(qc, "invalidateQueries");

    fireEvent.click(screen.getByRole("button", { name: "Pause all (3)" }));

    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith(
      "Nothing changed: 3 channels were already paused.",
    ));
    expect(toastError).not.toHaveBeenCalled();
    expect(toastSuccess).not.toHaveBeenCalledWith("Done: 3 channels paused now.");
  });

  it("partial failure: an error with the ids and NO success toast", async () => {
    patchMock.mockResolvedValue(batch({ alterados: 1, falharam: [B, C] }));
    render(wrap(<ConnectionsClient wahaConfigured={false} />));
    invalidations = vi.spyOn(qc, "invalidateQueries");

    fireEvent.click(screen.getByRole("button", { name: "Pause all (3)" }));

    await waitFor(() => expect(toastError).toHaveBeenCalledWith(
      `We couldn't pause 2 channels: ${B}, ${C}. 1 channel paused now.`,
    ));

    expect(toastSuccess).not.toHaveBeenCalled();

    await waitFor(() => expect(invalidationsList()).toBe(1));
  });

  it("network error becomes a warning, and the list is reloaded anyway", async () => {
    patchMock.mockRejectedValue(new Error("500"));
    render(wrap(<ConnectionsClient wahaConfigured={false} />));
    invalidations = vi.spyOn(qc, "invalidateQueries");

    fireEvent.click(screen.getByRole("button", { name: "Pause all (3)" }));

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("We couldn't change the channels' state."),
    );
    expect(toastSuccess).not.toHaveBeenCalled();
    await waitFor(() => expect(invalidationsList()).toBe(1));
    expect(patchMock).toHaveBeenCalledTimes(1);
  });

  it("each button only exists when it has a target", () => {

    listing.data = [channel(A), channel(B)];
    render(wrap(<ConnectionsClient wahaConfigured={false} />));
    expect(screen.getByRole("button", { name: "Pause all (2)" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Resume all/ })).not.toBeInTheDocument();
    cleanup();


    listing.data = [channel(A, { metadata: { disabled: true } })];
    render(wrap(<ConnectionsClient wahaConfigured={false} />));
    expect(screen.queryByRole("button", { name: /Pause all/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Resume all (1)" })).toBeInTheDocument();
  });

  it("Resume all uses the SAME route with disabled false", async () => {
    listing.data = [channel(A, { metadata: { disabled: true } })];
    patchMock.mockResolvedValue(batch({ disabled: false, pedidos: 1, alterados: 1 }));
    render(wrap(<ConnectionsClient wahaConfigured={false} />));

    fireEvent.click(screen.getByRole("button", { name: "Resume all (1)" }));

    await waitFor(() =>
      expect(patchMock).toHaveBeenCalledWith("/api/v1/channel-sessions/disabled", {
        disabled: false,
        ids: [A],
      }),
    );
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Done: 1 channel resumed now."));
    expect(toastError).not.toHaveBeenCalled();
  });

  it("Empty list does not offer any batch action", () => {
    listing.data = [];
    render(wrap(<ConnectionsClient wahaConfigured={false} />));
    expect(screen.queryByRole("button", { name: /Pause all/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Resume all/ })).not.toBeInTheDocument();
  });
});

describe("frasesDoLoteDePausa", () => {
  it("brings together what changed, what was already there and what was left out — without turning into a mistake", () => {
    expect(
      frasesDoLoteDePausa({
        disabled: true,
        pedidos: 3,
        alterados: 1,
        jaEstavam: 1,
        arquivados: 1,
        falharam: [],
      }),
    ).toEqual({
      sucesso: "Done: 1 channel paused now, 1 channel was already paused and 1 archived channel is left out.",
      erro: null,
    });
  });

  it("archived alone is neither success nor error: it is a 'nothing changed' that says why", () => {
    expect(
      frasesDoLoteDePausa({
        disabled: true,
        pedidos: 1,
        alterados: 0,
        jaEstavam: 0,
        arquivados: 1,
        falharam: [],
      }),
    ).toEqual({ sucesso: "Nothing changed: 1 archived channel is left out.", erro: null });
  });

  it("any id in failed kills the success phrase", () => {
    const phrases = frasesDoLoteDePausa({
      disabled: true,
      pedidos: 3,
      alterados: 3,
      jaEstavam: 0,
      arquivados: 0,
      falharam: [B],
    });
    expect(phrases.sucesso).toBeNull();
    expect(phrases.erro).toBe(`We couldn't pause 1 channel: ${B}. 3 channels paused now.`);
  });

  it("resume talks about reactivating, and the singular of a single account", () => {
    expect(
      frasesDoLoteDePausa({
        disabled: false,
        pedidos: 1,
        alterados: 1,
        jaEstavam: 0,
        arquivados: 0,
        falharam: [],
      }),
    ).toEqual({ sucesso: "Done: 1 channel resumed now.", erro: null });
    expect(
      frasesDoLoteDePausa({
        disabled: false,
        pedidos: 2,
        alterados: 0,
        jaEstavam: 2,
        arquivados: 0,
        falharam: [],
      }).sucesso,
    ).toBe("Nothing changed: 2 channels were already resumed.");
  });

  it("fails without anything changed, does not create an account: only the ids that did not leave", () => {
    expect(
      frasesDoLoteDePausa({
        disabled: true,
        pedidos: 2,
        alterados: 0,
        jaEstavam: 0,
        arquivados: 0,
        falharam: [A, C],
      }),
    ).toEqual({ sucesso: null, erro: `We couldn't pause 2 channels: ${A}, ${C}.` });
  });
});
