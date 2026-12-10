import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), erro: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiClient: api }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("sonner", () => ({ toast: { error: api.erro, success: vi.fn() } }));

import { VoiceChannelClient } from "@/components/connections/ChannelVoiceClient";

class Events {
  static abertos: Events[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  close = vi.fn();
  constructor() {
    Events.abertos.push(this);
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  Events.abertos = [];
  vi.stubGlobal("EventSource", Events);
  api.get.mockImplementation(async (url: string) => ({
    data: url.endsWith("opt-in") ? { ligada: true } : { paired: false },
  }));
  api.post.mockResolvedValue({ data: {} });
});
afterEach(() => vi.unstubAllGlobals());

describe("first voice pairing", () => {
  it("opens the events first and only then asks for pairing — a POST, without 'preparing'", async () => {
    render(<VoiceChannelClient wacallsConfigured />);
    fireEvent.click(await screen.findByRole("button", { name: "Pair voice calling" }));


    await waitFor(() => expect(Events.abertos).toHaveLength(1));
    expect(api.post).not.toHaveBeenCalled();
    await act(async () => Events.abertos[0]!.onopen?.());
    expect(api.post).toHaveBeenCalledExactlyOnceWith("/api/v1/voice/sessions/pair", {});
    await act(async () =>
      Events.abertos[0]!.onmessage?.({
        data: JSON.stringify({ type: "qr", dataUrl: "data:image/png;base64,cXI=" }),
      }),
    );
    expect(screen.getByAltText("QR code to pair voice calling")).toBeVisible();


    await act(async () => Events.abertos[0]!.onopen?.());
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  it("Expired QR disappears from the screen, warns you, and the button returns — instead of leaving a dead code", async () => {
    render(<VoiceChannelClient wacallsConfigured />);
    fireEvent.click(await screen.findByRole("button", { name: "Pair voice calling" }));
    await waitFor(() => expect(Events.abertos).toHaveLength(1));
    await act(async () => Events.abertos[0]!.onopen?.());
    await act(async () =>
      Events.abertos[0]!.onmessage?.({
        data: JSON.stringify({ type: "qr", dataUrl: "data:image/png;base64,cXI=" }),
      }),
    );
    expect(screen.getByAltText("QR code to pair voice calling")).toBeVisible();
    await act(async () => Events.abertos[0]!.onmessage?.({ data: JSON.stringify({ type: "expired" }) }));
    expect(screen.queryByAltText("QR code to pair voice calling")).toBeNull();
    expect(api.erro).toHaveBeenCalledWith("The pairing code expired. Click Pair to generate another one.");
    expect(Events.abertos[0]!.close).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Pair voice calling" })).toBeEnabled();
  });

  it("409 'already paired' rereads screen state — route just corrected bank", async () => {
    api.post.mockRejectedValueOnce(new Error("voice_already_paired"));
    render(<VoiceChannelClient wacallsConfigured />);
    fireEvent.click(await screen.findByRole("button", { name: "Pair voice calling" }));
    await waitFor(() => expect(Events.abertos).toHaveLength(1));
    const readingsBefore = api.get.mock.calls.filter((c) => String(c[0]).endsWith("/status")).length;
    await act(async () => Events.abertos[0]!.onopen?.());
    await waitFor(() =>
      expect(api.get.mock.calls.filter((c) => String(c[0]).endsWith("/status")).length).toBe(readingsBefore + 1),
    );
  });

  it("loss of connection with the QR on the screen removes the dead code and returns the button", async () => {
    render(<VoiceChannelClient wacallsConfigured />);
    fireEvent.click(await screen.findByRole("button", { name: "Pair voice calling" }));
    await waitFor(() => expect(Events.abertos).toHaveLength(1));
    await act(async () => Events.abertos[0]!.onopen?.());
    await act(async () =>
      Events.abertos[0]!.onmessage?.({
        data: JSON.stringify({ type: "qr", dataUrl: "data:image/png;base64,cXI=" }),
      }),
    );
    act(() => Events.abertos[0]!.onerror?.());
    expect(screen.queryByAltText("QR code to pair voice calling")).toBeNull();
    expect(screen.getByRole("button", { name: "Pair voice calling" })).toBeEnabled();
  });

  it("Connection failure notifies the person and allows them to try again", async () => {
    render(<VoiceChannelClient wacallsConfigured />);
    fireEvent.click(await screen.findByRole("button", { name: "Pair voice calling" }));
    await waitFor(() => expect(Events.abertos).toHaveLength(1));
    act(() => Events.abertos[0]!.onerror?.());
    expect(api.erro).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Pair voice calling" })).toBeEnabled();
  });
});
