import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

const AGENT = "44444444-4444-4444-8444-444444444444";
const CHANNEL = "22222222-2222-4222-8222-222222222222";

const OF_TEAM = "+5511987654321";
const OF_OUT = "+5511955554444";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiClient: api }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));

import { TestPanel } from "@/app/app/ai/agents/[id]/_components/TestPanel";

const AGENT_ROW = { id: AGENT, name: "Sofia", published_version_id: null } as never;

const VERSION = {
  id: "v1",
  version_number: 1,
  status: "published",
  provider: "anthropic",
  model: "claude-sonnet-5",
  channel_session_id: CHANNEL,
} as never;

function openTabTeste(options: {
  modo?: "open" | "pre_go_live" | "allowlist";
  quantos?: number;
  readOnly?: boolean;
} = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const channel = {
    id: CHANNEL,
    display_name: "WhatsApp da clínica",
    status: "WORKING",
    phone_number: null,
    aceitaMensagemLivre: true,
    acessoDaAi: { mode: options.modo ?? "pre_go_live", testNumbersCount: options.quantos ?? 1 },
  };
  render(
    <QueryClientProvider client={qc}>
      <TestPanel
        agent={AGENT_ROW}
        draft={null}
        published={VERSION}
        readOnly={options.readOnly}
        channelSessions={[channel] as never}
      />
    </QueryClientProvider>,
  );
  return () => screen.getByLabelText(/Phone \(optional\)/i);
}

describe("Test tab — channel test mode", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.get.mockResolvedValue({ data: { mode: "pre_go_live", test_phone_numbers: [OF_TEAM] } });
  });

  it("number not listed: says AI would not respond to it on WhatsApp", async () => {
    const phone = openTabTeste();
    fireEvent.change(phone(), { target: { value: OF_OUT } });

    const notice = await screen.findByTestId("aviso-modo-de-teste");
    expect(notice).toHaveTextContent(/TEST MODE/i);
    expect(notice).toHaveTextContent(new RegExp(OF_OUT.replace("+", "\\+")));
    expect(notice).toHaveTextContent(/The number \+5511955554444 isn't on this channel's test list:/i);


    expect(notice).toHaveTextContent(/The test here doesn't go through the channel:/i);
    expect(screen.getByRole("link", { name: /Configure AI access/i })).toHaveAttribute(
      "href",
      "/app/connections",
    );
  });

  it("number that IS in the list: no warning", async () => {
    const phone = openTabTeste();
    fireEvent.change(phone(), { target: { value: OF_TEAM } });



    await waitFor(() => expect(api.get).toHaveBeenCalled());
    expect(screen.queryByTestId("aviso-modo-de-teste")).toBeNull();
  });

  it("channel open to the public: no warning, nor search for the list", async () => {
    const phone = openTabTeste({ modo: "open" });
    fireEvent.change(phone(), { target: { value: OF_OUT } });

    expect(screen.queryByTestId("aviso-modo-de-teste")).toBeNull();
    expect(api.get).not.toHaveBeenCalled();
  });

  it("without permission to edit: does not ask for the list (avoids 403) and does not offer the link", async () => {
    const phone = openTabTeste({ readOnly: true });


    fireEvent.change(phone(), { target: { value: OF_OUT } });

    expect(screen.queryByTestId("aviso-modo-de-teste")).toBeNull();
    expect(api.get).not.toHaveBeenCalled();
  });

  it("empty list on the channel: the warning is to register who will test", async () => {
    const phone = openTabTeste({ quantos: 0 });
    fireEvent.change(phone(), { target: { value: OF_OUT } });

    const notice = await screen.findByTestId("aviso-modo-de-teste");
    expect(notice).toHaveTextContent(/No number authorized on this channel:/i);
    expect(api.get).not.toHaveBeenCalled();
  });
});
