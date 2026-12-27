import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AddressBookSummary } from "@/hooks/contacts/useSyncPhoneContacts";
import { SyncPhoneContactsDialog } from "./SyncPhoneContactsDialog";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), info: vi.fn(), warning: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/hooks/channels/useChannelSessions", async () => {
  const { DEFAULT_CHANNEL_PROVIDER } = await vi.importActual<
    typeof import("@/lib/channels/capabilities")
  >("@/lib/channels/capabilities");
  return {
    useChannelSessions: () => ({
      data: [
        {
          id: "canal-1",
          provider: DEFAULT_CHANNEL_PROVIDER,
          status: "WORKING",
          display_name: "Comercial",
          phone_number: "+5511900000000",
        },
      ],
      isLoading: false,
      isError: false,
    }),
    channelLabel: (c: { display_name: string | null }) => c.display_name ?? "",
  };
});

function summary(partial: Partial<AddressBookSummary>): AddressBookSummary {
  return {
    lidos: 0,
    importados: 0,
    ja_existentes: 0,
    ignorados: 0,
    erros: 0,
    truncado: false,
    proximo_offset: null,
    ...partial,
  };
}

const fetchMock = vi.fn();

function responseOfRoute(data: AddressBookSummary) {
  return Promise.resolve(new Response(JSON.stringify({ data }), { status: 200 }));
}

function bodiesSentItems(): Array<{ channel_session_id: string; offset: number }> {
  return fetchMock.mock.calls.map(([, init]) => JSON.parse(String((init as RequestInit).body)));
}

function mount() {
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <SyncPhoneContactsDialog open onOpenChange={() => {}} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("SyncPhoneContactsDialog — resumption", () => {
  it("The next click sends the `proximo_offset` returned by the summary", async () => {
    const user = userEvent.setup();
    fetchMock
      .mockReturnValueOnce(
        responseOfRoute(
          summary({ lidos: 1000, importados: 500, ja_existentes: 500, truncado: true, proximo_offset: 500 }),
        ),
      )
      .mockReturnValueOnce(responseOfRoute(summary({ lidos: 500, importados: 500 })));

    mount();
    await user.click(await screen.findByRole("button", { name: "Sync" }));

    expect(await screen.findByText("1000 read from the device")).toBeInTheDocument();
    expect(screen.getByText("500 imported")).toBeInTheDocument();
    const continueLocal = await screen.findByRole("button", { name: "Continue where it left off" });
    expect(screen.queryByRole("button", { name: "Sync again" })).toBeNull();

    await user.click(continueLocal);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(bodiesSentItems()).toEqual([
      { channel_session_id: "canal-1", offset: 0 },
      { channel_session_id: "canal-1", offset: 500 },
    ]);

    expect(await screen.findByRole("button", { name: "Sync again" })).toBeInTheDocument();
    expect(screen.queryByText(/hit the cap/i)).toBeNull();
    expect(screen.queryByRole("button", { name: "Continue where it left off" })).toBeNull();
  });

  it("An address book fitting one pass resolves on the first click without a pending cursor", async () => {
    const userLocal = userEvent.setup();
    fetchMock.mockReturnValueOnce(responseOfRoute(summary({ lidos: 12, importados: 12 })));

    mount();
    await userLocal.click(await screen.findByRole("button", { name: "Sync" }));

    expect(await screen.findByText("12 imported")).toBeInTheDocument();
    expect(screen.queryByText(/hit the cap/i)).toBeNull();
    expect(screen.queryByRole("button", { name: "Continue where it left off" })).toBeNull();
    expect(screen.getByRole("button", { name: "Sync again" })).toBeInTheDocument();
    expect(bodiesSentItems()).toEqual([{ channel_session_id: "canal-1", offset: 0 }]);
  });
});

function errorOfRoute(status: number, code: string, message: string) {
  return Promise.resolve(
    new Response(JSON.stringify({ error: { code, message, request_id: "req-1" } }), { status }),
  );
}

describe("SyncPhoneContactsDialog — failure reason (#4102)", () => {
  it("Disabled archive appears as the OPTION'S PROBLEM with the path to enable it", async () => {
    const userLocal2 = userEvent.setup();
    fetchMock.mockReturnValueOnce(
      errorOfRoute(
        409,
        "channel_acervo_desligado",
        "The phone's contacts can't be read: turn on the 'Keep history from before linking' option in Connections and connect the number again. Without this option the device doesn't deliver the contacts.",
      ),
    );

    mount();
    await userLocal2.click(await screen.findByRole("button", { name: "Sync" }));

    const notice = await screen.findByRole("alert");
    expect(notice).toHaveTextContent("Keep history from before linking");
    expect(notice).not.toHaveTextContent(/didn't respond/i);
    expect(notice).not.toHaveTextContent(/it's connected/i);
    expect(screen.getByRole("link", { name: "Open Connections" })).toHaveAttribute("href", "/app/connections");
    expect(vi.mocked(toast.error)).toHaveBeenCalledWith(expect.stringContaining("Keep history from before linking"));
  });

  it("A real timeout still reports unresponsive WhatsApp without promising an option", async () => {
    const userLocal3 = userEvent.setup();
    fetchMock.mockReturnValueOnce(
      errorOfRoute(
        504,
        "channel_timeout",
        "This number's WhatsApp didn't respond. Check that it's connected and try again.",
      ),
    );

    mount();
    await userLocal3.click(await screen.findByRole("button", { name: "Sync" }));

    const noticeLocal = await screen.findByRole("alert");
    expect(noticeLocal).toHaveTextContent("didn't respond");
    expect(noticeLocal).not.toHaveTextContent(/Keep history from before linking/i);
    expect(screen.queryByRole("link", { name: "Open Connections" })).toBeNull();
  });
});
