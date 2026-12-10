import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ valor: {} as Record<string, unknown> }));
vi.mock("@/components/voice/VoiceCallContext", () => ({ useVoiceCall: () => session.valor }));
vi.mock("@/hooks/contacts/useContact", () => ({ useContact: () => ({ data: undefined }) }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));

import { ActiveCallPanel } from "@/components/voice/ActiveCallPanel";

function inCall(over: Record<string, unknown> = {}) {
  session.valor = {
    call: {
      id: "c1",
      contact_id: null,
      direction: "outbound",
      peer_phone: "553198966398",
      status: "connected",
      answered_at: new Date().toISOString(),
    },
    muted: false,
    connectingMedia: false,
    estadoDaMidia: "aberta",
    midiaEmOutraAba: false,
    encerrando: false,
    toggleMute: vi.fn(),
    hangUp: vi.fn(),
    ouvirAqui: vi.fn(),
    ...over,
  };
  render(<ActiveCallPanel />);
}

beforeEach(() => vi.clearAllMocks());

describe("the dashboard media notice", () => {
  it("audio in another tab: say that and offer to bring it here", () => {
    inCall({ midiaEmOutraAba: true, estadoDaMidia: "ociosa" });
    expect(screen.getByText("This call's audio is open in another tab")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Listen here" }));
    expect(session.valor.ouvirAqui).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("No audio: the voice channel didn't open")).toBeNull();
  });

  it("channel that opened and crashed says 'crashed', not 'didn't open'", () => {
    inCall({ estadoDaMidia: "caiu" });
    expect(screen.getByText("The audio dropped")).toBeVisible();
    expect(screen.queryByText("No audio: the voice channel didn't open")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reconnect audio" }));
    expect(session.valor.ouvirAqui).toHaveBeenCalledTimes(1);
  });

  it("channel that never opened keeps the serious warning and offers to try again", () => {
    inCall({ estadoDaMidia: "sem_rota" });
    expect(screen.getByText("No audio: the voice channel didn't open")).toBeVisible();
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
  });

  it("Failed opening alerts you with the phone ringing and offers to try again", () => {
    inCall({
      estadoDaMidia: "falhou",
      call: { id: "c1", contact_id: null, direction: "outbound", peer_phone: "553198966398", status: "ringing", answered_at: null },
    });
    expect(screen.getByText("I couldn't open the audio. Check your microphone.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(session.valor.ouvirAqui).toHaveBeenCalledTimes(1);
  });

  it("with audio, no warning", () => {
    inCall({ estadoDaMidia: "com_audio" });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("closing: the button is disabled — the second click does not come out", () => {
    inCall({ encerrando: true });
    const button = screen.getByRole("button", { name: "End call" });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(session.valor.hangUp).not.toHaveBeenCalled();
  });
});
