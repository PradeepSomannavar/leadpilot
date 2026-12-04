import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { ApiError } from "@/lib/api/types";
import type { ChannelDeletionImpact } from "@/app/api/v1/channel-sessions/[id]/route";
import type * as CanaisModule from "@/hooks/channels/useChannelSessions";
import type { ChannelSession } from "@/hooks/channels/useChannelSessions";

const getMock = vi.fn();
const deleteMock = vi.fn();
const postMock = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (...a: unknown[]) => getMock(...a),
    post: (...a: unknown[]) => postMock(...a),
    delete: (...a: unknown[]) => deleteMock(...a),
  },
}));

const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock("sonner", () => ({
  toast: { success: (m: string) => toastSuccess(m), error: (m: string) => toastError(m) },
}));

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

import { ConnectionsClient, frasesDoImpacto } from "@/components/connections/ConnectionsClient";
import { ConnectionHealthDot } from "@/components/connections/ConnectionHealthDot";

function channel(over: Partial<ChannelSession> = {}): ChannelSession {
  return {
    id: "canal-1",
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

const IMPACTO_ARCHIVES: ChannelDeletionImpact = {
  outcome: "archive",
  history: { conversations: 12, messages: 340, agent_versions: 0, voice_calls: 0 },
  configuration: { ai_routers: 1, channel_knobs: 0, before_send_traces: 7 },
};

function wrap(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{ui}</QueryClientProvider>;
}

beforeEach(() => {
  getMock.mockReset();
  deleteMock.mockReset();
  postMock.mockReset();
  toastError.mockReset();
  toastSuccess.mockReset();
  listing.data = [channel()];
  listing.isLoading = false;
  listing.isError = false;
  listing.schemaOutdated = false;
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("failed listing does not become 'first install'", () => {
  it("loading error appears as an error, not as a zero number", () => {
    listing.data = undefined;
    listing.isError = true;

    render(wrap(<ConnectionsClient wahaConfigured />));

    expect(screen.getByText("Couldn't load your numbers.")).toBeInTheDocument();
    expect(screen.getByText(/Couldn't load your numbers — this list isn't showing what actually exists\./)).toBeInTheDocument();
    expect(screen.queryByText(/Conecte seu primeiro número/)).not.toBeInTheDocument();
    expect(screen.queryByText(/No numbers connected yet/)).not.toBeInTheDocument();
  });

  it("org really without a number keeps seeing the first connection invitation", () => {
    listing.data = [];

    render(wrap(<ConnectionsClient wahaConfigured />));

    expect(screen.getByText(/Connect your first WhatsApp number to start handling conversations\./)).toBeInTheDocument();
  });

  it("bank without migration: warns that deleted channel returns to the list", () => {
    listing.schemaOutdated = true;

    render(wrap(<ConnectionsClient wahaConfigured />));

    expect(screen.getByText(/keep showing up in this list/)).toBeInTheDocument();
  });

  it("sidebar dot doesn't say 'No connection' when list failed", () => {
    listing.data = undefined;
    listing.isError = true;

    render(wrap(<ConnectionHealthDot />));

    expect(screen.getByLabelText("Couldn't check the connections")).toBeInTheDocument();
  });
});

describe("Delete without active WhatsApp service", () => {
  it("is disabled for the number paired by QR, saying why", () => {
    render(wrap(<ConnectionsClient wahaConfigured={false} />));

    const button = screen.getByRole("button", { name: /^Delete Sales — unavailable/ });
    expect(button).toBeDisabled();
  });

  it("remains available for the channel that does not depend on transport", () => {
    listing.data = [channel({ waha_session_name: null, display_name: "Oficial" })];

    render(wrap(<ConnectionsClient wahaConfigured={false} />));

    expect(screen.getByRole("button", { name: "Delete Oficial" })).toBeEnabled();
  });
});

describe("Reconnect is not offered to those who do not live in transit", () => {
  it("official channel does not receive the button", () => {
    listing.data = [channel({ waha_session_name: null, display_name: "Oficial" })];

    render(wrap(<ConnectionsClient wahaConfigured />));

    expect(screen.queryByRole("button", { name: /Reconnect/ })).not.toBeInTheDocument();

    expect(screen.getByRole("button", { name: "Delete Oficial" })).toBeInTheDocument();
  });

  it("number paired by QR continues to receive the button", () => {
    render(wrap(<ConnectionsClient wahaConfigured />));

    expect(screen.getByRole("button", { name: /Reconnect/ })).toBeEnabled();
  });
});

describe("delete dialog tells the truth before the click", () => {
  it("consumes the preflight and lists what is saved and what stops responding", async () => {
    getMock.mockResolvedValue({ data: { deletion_impact: IMPACTO_ARCHIVES } });

    render(wrap(<ConnectionsClient wahaConfigured />));
    fireEvent.click(screen.getByRole("button", { name: "Delete Sales" }));

    await waitFor(() =>
      expect(getMock).toHaveBeenCalledWith("/api/v1/channel-sessions/canal-1?impact=1"),
    );
    expect(await screen.findByText("Stays in the inbox: 12 conversations and 340 messages.")).toBeInTheDocument();
    expect(
      screen.getByText("Stays saved, but without a number — stops responding: 1 AI router."),
    ).toBeInTheDocument();


    expect(screen.queryByText(/scan the QR again/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/only the channel is removed/i)).not.toBeInTheDocument();
  });

  it("Don't let it be confirmed until you know what's going to happen", async () => {
    getMock.mockReturnValue(new Promise(() => {}));

    render(wrap(<ConnectionsClient wahaConfigured />));
    fireEvent.click(screen.getByRole("button", { name: "Delete Sales" }));

    const confirm = await screen.findByRole("button", { name: "Delete" });
    expect(confirm).toBeDisabled();
    expect(screen.getByText(/Checking what's linked to this number/i)).toBeInTheDocument();
  });

  it("preflight that failed does not become a promise: he admits he doesn't know", async () => {
    getMock.mockRejectedValue(new Error("500"));

    render(wrap(<ConnectionsClient wahaConfigured />));
    fireEvent.click(screen.getByRole("button", { name: "Delete Sales" }));

    expect(await screen.findByText(/Couldn't check what's linked to this number/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete" })).toBeEnabled();
  });

  it("confirm uses the impact that DELETE returns to count the preserved conversation", async () => {
    getMock.mockResolvedValue({ data: { deletion_impact: IMPACTO_ARCHIVES } });
    deleteMock.mockResolvedValue({
      data: { id: "canal-1", archived: true, impact: IMPACTO_ARCHIVES },
    });

    render(wrap(<ConnectionsClient wahaConfigured />));
    fireEvent.click(screen.getByRole("button", { name: "Delete Sales" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));

    await waitFor(() =>
      expect(deleteMock).toHaveBeenCalledWith("/api/v1/channel-sessions/canal-1"),
    );
    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith(
        "Channel removed. 12 conversations continue in the inbox.",
      ),
    );
  });
});

describe("frasesDoImpacto", () => {
  it("virgin channel: says there is nothing connected — this is the only case in which the line disappears", () => {
    expect(
      frasesDoImpacto({
        outcome: "delete",
        history: { conversations: 0, messages: 0, agent_versions: 0, voice_calls: 0 },
        configuration: { ai_routers: 0, channel_knobs: 0, before_send_traces: 0 },
      }),
    ).toEqual(["This number has no conversations, messages, or settings linked to it."]);
  });

  it("zero count does not become a sentence", () => {
    const phrases = frasesDoImpacto({
      outcome: "archive",
      history: { conversations: 0, messages: 0, agent_versions: 2, voice_calls: 0 },
      configuration: { ai_routers: 0, channel_knobs: 0, before_send_traces: 0 },
    });
    expect(phrases).toEqual(["Stays saved, but without a number — stops responding: 2 agent versions."]);
  });

  it("hanging voice call: the phrase appears, and its number is what the panel shows", () => {
    const phrases = frasesDoImpacto({
      outcome: "archive",
      history: { conversations: 0, messages: 0, agent_versions: 0, voice_calls: 3 },
      configuration: { ai_routers: 0, channel_knobs: 0, before_send_traces: 0 },
    });
    expect(phrases).toEqual(["Stays in the inbox: 3 voice calls."]);
  });

  it("just one call: the sentence is in the singular", () => {
    const phrases = frasesDoImpacto({
      outcome: "archive",
      history: { conversations: 0, messages: 0, agent_versions: 0, voice_calls: 1 },
      configuration: { ai_routers: 0, channel_knobs: 0, before_send_traces: 0 },
    });
    expect(phrases).toEqual(["Stays in the inbox: 1 voice call."]);
  });

  it("just audit hanging: explains the archiving instead of promising that there is nothing", () => {
    const phrases = frasesDoImpacto({
      outcome: "archive",
      history: { conversations: 0, messages: 0, agent_versions: 0, voice_calls: 0 },
      configuration: { ai_routers: 0, channel_knobs: 0, before_send_traces: 4 },
    });
    expect(phrases).toEqual([
      "This channel has internal records, so it's archived instead of deleted.",
    ]);
  });
});


describe("copy connection details to HTTP self-host", () => {
  it.each([true, false])("fallback execCommand=%s gives feedback and preserves detail", async (copied) => {
    listing.data = [];
    getMock.mockResolvedValue({ data: { channels: [], members: [] } });
    postMock.mockRejectedValue(new ApiError(502, "connection_repair_required", { operation: "start" }, "request-owned"));
    vi.stubGlobal("navigator", {});
    document.execCommand = vi.fn().mockReturnValue(copied);
    render(wrap(<ConnectionsClient wahaConfigured />));
    fireEvent.click(screen.getByRole("button", { name: "Connect new WhatsApp" }));
    const details = await screen.findByText(/request-owned/);
    fireEvent.click(screen.getByText("Details for support"));
    fireEvent.click(screen.getByRole("button", { name: "Copy details" }));
    await waitFor(() => expect(document.execCommand).toHaveBeenCalledWith("copy"));
    await waitFor(() => expect(copied ? toastSuccess : toastError).toHaveBeenCalledWith(
      copied ? "Copied!" : "Couldn't copy. Select and copy manually.",
    ));
    expect(details).toHaveTextContent("connection_repair_required");
    expect(details).toHaveTextContent("request-owned");
  });
});
