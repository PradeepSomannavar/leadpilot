import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { VideoCallButton } from "@/components/inbox/VideoCallButton";

const sendMock = vi.hoisted(() => vi.fn());
const copyMock = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/inbox/useSendMessage", () => ({
  useSendMessage: () => ({ mutate: sendMock, isPending: false }),
}));


vi.mock("@/lib/clipboard", () => ({
  copyToClipboard: (text: string) => copyMock(text) as Promise<boolean>,
}));

const CONVERSATION = "3f1d2b7c-9a44-4e11-8f21-5b6c7d8e9f00";



const CHANNEL_WITH_WINDOW = "meta_cloud";

function injetaServer(value: string | undefined) {
  if (typeof window !== "undefined") {
    window.__PUBLIC_ENV__ = { ...(window.__PUBLIC_ENV__ ?? {}), JITSI_SERVER_URL: value };
  }
}


function lastMessage(hoursBehind: number) {
  return new Date(Date.now() - hoursBehind * 3_600_000).toISOString();
}

function openDialog() {
  return userEvent.setup().click(screen.getByTestId("btn-videochamada"));
}

function linkOfRoom(): HTMLAnchorElement {
  const inValue = screen.getByTestId("btn-abrir-sala");
  return (inValue.tagName === "A" ? inValue : inValue.querySelector("a")) as HTMLAnchorElement;
}

describe("VideoCallButton", () => {
  beforeEach(() => {
    sendMock.mockReset();
    copyMock.mockReset();
    copyMock.mockResolvedValue(true);
    sendMock.mockImplementation((args: unknown, cb?: { onSuccess?: () => void }) => {
      cb?.onSuccess?.();
    });
    injetaServer(undefined);
  });

  it("without JITSI_SERVER_URL the button does not render (hides, never error)", () => {
    const { container } = render(
      <VideoCallButton
        conversationId={CONVERSATION}
        provider={CHANNEL_WITH_WINDOW}
        lastInboundAt={lastMessage(1)}
      />,
    );
    expect(screen.queryByTestId("btn-videochamada")).toBeNull();
    expect(container).toBeEmptyDOMElement();
  });

  it("the room goes to a NEW TAB — iframe does not receive camera or microphone", async () => {
    injetaServer("https://meet.jit.si");
    render(
      <VideoCallButton
        conversationId={CONVERSATION}
        provider={CHANNEL_WITH_WINDOW}
        lastInboundAt={lastMessage(1)}
      />,
    );
    await openDialog();


    expect(screen.queryByTestId("iframe-videochamada")).toBeNull();
    expect(document.querySelector("iframe")).toBeNull();

    const a = linkOfRoom();
    expect(a.getAttribute("target")).toBe("_blank");


    expect(a.getAttribute("rel") ?? "").toContain("noopener");

    expect(a.getAttribute("rel") ?? "").toContain("noreferrer");
    expect(a.getAttribute("href")).toMatch(/^https:\/\/meet\.jit\.si\/sala-/);

    expect(a.getAttribute("href")).not.toMatch(/^javascript:/i);
  });

  it("the room is randomized by opening — closing and reopening are not the same call", async () => {
    injetaServer("https://meet.jit.si");
    const user = userEvent.setup();
    render(
      <VideoCallButton
        conversationId={CONVERSATION}
        provider={CHANNEL_WITH_WINDOW}
        lastInboundAt={lastMessage(1)}
      />,
    );

    await user.click(screen.getByTestId("btn-videochamada"));
    const first = linkOfRoom().getAttribute("href");
    expect(first).toMatch(/^https:\/\/meet\.jit\.si\/sala-/);


    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByTestId("btn-abrir-sala")).toBeNull());

    await user.click(screen.getByTestId("btn-videochamada"));
    const second = linkOfRoom().getAttribute("href");
    expect(second).not.toBe(first);


    expect(second).not.toContain(CONVERSATION);
  });

  it("'Send link in conversation' sends the URL as a message for this conversation", async () => {
    injetaServer("https://meet.jit.si");
    render(
      <VideoCallButton
        conversationId={CONVERSATION}
        provider={CHANNEL_WITH_WINDOW}
        lastInboundAt={lastMessage(1)}
      />,
    );
    await openDialog();
    const href = linkOfRoom().getAttribute("href")!;

    await userEvent.click(screen.getByTestId("btn-enviar-link-video"));
    await waitFor(() => {
      expect(sendMock).toHaveBeenCalledWith(
        { conversation_id: CONVERSATION, body: href },
        expect.anything(),
      );
    });
    expect(sendMock.mock.calls.length).toBe(1);
  });

  it("'Copy link' doesn't touch the API: it's just clipboard", async () => {
    injetaServer("https://meet.jit.si");
    render(
      <VideoCallButton
        conversationId={CONVERSATION}
        provider={CHANNEL_WITH_WINDOW}
        lastInboundAt={lastMessage(1)}
      />,
    );
    await openDialog();
    const href = linkOfRoom().getAttribute("href")!;

    await userEvent.click(screen.getByTestId("btn-copiar-link-video"));
    await waitFor(() => expect(copyMock).toHaveBeenCalledWith(href));
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("window closed: sending turns off and the REASON is visible", async () => {
    injetaServer("https://meet.jit.si");
    render(
      <VideoCallButton
        conversationId={CONVERSATION}
        provider={CHANNEL_WITH_WINDOW}

        lastInboundAt={lastMessage(48)}
      />,
    );
    await openDialog();

    const button = screen.getByTestId("btn-enviar-link-video");
    expect(button).toBeDisabled();


    expect(screen.getByTestId("video-bloqueio").textContent).toContain(
      "Time since the 24-hour window closed:",
    );

    expect(screen.getByTestId("btn-abrir-sala")).toBeTruthy();
    expect(screen.getByTestId("btn-copiar-link-video")).toBeEnabled();

    await userEvent.click(button);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("client never wrote: window never opened, and the text says this (does not invent duration)", async () => {
    injetaServer("https://meet.jit.si");
    render(
      <VideoCallButton conversationId={CONVERSATION} provider={CHANNEL_WITH_WINDOW} lastInboundAt={null} />,
    );
    await openDialog();

    expect(screen.getByTestId("btn-enviar-link-video")).toBeDisabled();
    expect(screen.getByTestId("video-bloqueio").textContent).toContain(
      "The client hasn't written yet — the 24-hour window never opened.",
    );
  });

  it("unrestricted channel (unknown provider / no session) doesn't crash anything", async () => {
    injetaServer("https://meet.jit.si");
    render(<VideoCallButton conversationId={CONVERSATION} provider={null} lastInboundAt={null} />);
    await openDialog();



    expect(screen.getByTestId("btn-enviar-link-video")).toBeEnabled();
    expect(screen.queryByTestId("video-bloqueio")).toBeNull();
  });

  it("blocking coming from the header locks the same (contact blocked, conversation closed…)", async () => {
    injetaServer("https://meet.jit.si");
    render(
      <VideoCallButton
        conversationId={CONVERSATION}
        provider={CHANNEL_WITH_WINDOW}
        lastInboundAt={lastMessage(1)}
        bloqueio="Contact blocked — sending messages disabled."
      />,
    );
    await openDialog();

    expect(screen.getByTestId("btn-enviar-link-video")).toBeDisabled();
    expect(screen.getByTestId("video-bloqueio").textContent).toContain("Contact blocked — sending messages disabled.");
  });

  it("network without approved model (zernio_social): the text is that of the composer, does not offer a model", async () => {
    injetaServer("https://meet.jit.si");
    render(
      <VideoCallButton
        conversationId={CONVERSATION}
        provider="zernio_social"
        lastInboundAt={lastMessage(48)}
      />,
    );
    await openDialog();

    expect(screen.getByTestId("btn-enviar-link-video")).toBeDisabled();
    const reason = screen.getByTestId("video-bloqueio").textContent ?? "";
    expect(reason).toBe(
      "Wait for a new message from the client to reopen support on this network.",
    );
    expect(reason).not.toContain("modelo aprovado");
  });

  it("conversation ended: send hangs up without made-up text like composer", async () => {
    injetaServer("https://meet.jit.si");
    render(
      <VideoCallButton
        conversationId={CONVERSATION}
        provider={CHANNEL_WITH_WINDOW}
        lastInboundAt={lastMessage(1)}
        encerrada
      />,
    );
    await openDialog();

    expect(screen.getByTestId("btn-enviar-link-video")).toBeDisabled();


    expect(screen.queryByTestId("video-bloqueio")).toBeNull();
    expect(screen.getByTestId("btn-copiar-link-video")).toBeEnabled();
  });
});
