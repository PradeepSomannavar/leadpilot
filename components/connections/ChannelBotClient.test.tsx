import { beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { BotChannelClient } from "./ChannelBotClient";

const h = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), remove: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiClient: { get: h.get, post: h.post, delete: h.remove } }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("./ChannelAiAccess", () => ({ ChannelAiAccess: () => <div>IA pausada</div> }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const disconnected = {
  label: "Robô",
  connected: false,
  channel_session_id: null,
  bot_id: null,
  display_name: null,
  status: null,
  has_token: false,
  webhook_url: null,
};

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function mount() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <BotChannelClient />
    </QueryClientProvider>,
  );
}

it("Connects with the pasted token and clears the field — the token never returns to the screen", async () => {
  h.get.mockResolvedValue({ data: disconnected });
  h.post.mockResolvedValue({ data: { connected: true } });
  mount();
  await screen.findByText("Not connected");

  const field = screen.getByLabelText("Bot token") as HTMLInputElement;
  const button = screen.getByRole("button", { name: "Connect" });
  expect(button).toHaveProperty("disabled", true);

  fireEvent.change(field, { target: { value: "123456789:AAH-um-token-bem-comprido" } });
  fireEvent.click(button);

  await waitFor(() => expect(h.post).toHaveBeenCalledWith("/api/v1/channels/bot", { token: "123456789:AAH-um-token-bem-comprido" }));
  await waitFor(() => expect(field.value).toBe(""));
});

it("Connected: shows the bot and disconnects through neutral connection deletion", async () => {
  h.get.mockResolvedValue({
    data: { ...disconnected, connected: true, channel_session_id: "sess-1", display_name: "Acme", status: "WORKING", has_token: true },
  });
  h.remove.mockResolvedValue({ data: { id: "sess-1" } });
  mount();
  expect((await screen.findByTestId("canal-bot-nome")).textContent).toBe("Acme");

  fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
  await waitFor(() => expect(h.remove).toHaveBeenCalledWith("/api/v1/channel-sessions/sess-1"));
});
