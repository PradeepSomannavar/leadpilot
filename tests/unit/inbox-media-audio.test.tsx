import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { AudioPlayer } from "@/components/inbox/media/AudioPlayer";

const notice = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { warning: notice, error: vi.fn(), success: vi.fn() } }));

beforeAll(() => {

  Object.defineProperty(window.HTMLMediaElement.prototype, "play", {
    configurable: true,
    value: vi.fn().mockResolvedValue(undefined),
  });
  Object.defineProperty(window.HTMLMediaElement.prototype, "pause", {
    configurable: true,
    value: vi.fn(),
  });
});

describe("AudioPlayer", () => {
  it("renders with endpoint src and controls", () => {
    render(<AudioPlayer messageId="m3" isOutbound={false} />);
    expect(screen.getByRole("button", { name: /Play audio/i })).toBeInTheDocument();
    expect(screen.getByRole("slider", { name: /Progress/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Playback speed/i })).toHaveTextContent("1x");
  });

  it("toggle play/pause", async () => {
    render(<AudioPlayer messageId="m3" isOutbound={false} />);
    const btn = screen.getByRole("button", { name: /Play audio/i });
    fireEvent.click(btn);

    expect(await screen.findByRole("button", { name: /Pause/i })).toBeInTheDocument();
  });

  it("Cycles speed 1x → 1.5x → 2x → 1x", () => {
    render(<AudioPlayer messageId="m3" isOutbound={false} />);
    const rate = screen.getByRole("button", { name: /Playback speed/i });
    fireEvent.click(rate);
    expect(rate).toHaveTextContent("1.5x");
    fireEvent.click(rate);
    expect(rate).toHaveTextContent("2x");
    fireEvent.click(rate);
    expect(rate).toHaveTextContent("1x");
  });

  it("resiliente a duration Infinity (OGG stream): max=1 fallback, healing ao refinar", async () => {
    const { container } = render(<AudioPlayer messageId="m3" isOutbound={false} />);
    const input = screen.getByRole("slider");


    const audio = container.querySelector("audio") as HTMLAudioElement;
    Object.defineProperty(audio, "duration", {
      configurable: true,
      value: Infinity,
    });
    act(() => {
      audio.dispatchEvent(new Event("loadedmetadata"));
    });


    await waitFor(() => expect(input).toHaveAttribute("max", "1"));


    Object.defineProperty(audio, "duration", { value: 42 });
    act(() => {
      audio.dispatchEvent(new Event("durationchange"));
    });


    await waitFor(() => expect(input).toHaveAttribute("max", "42"));
  });

  it("error loading displays MediaUnavailable", async () => {
    const { container } = render(<AudioPlayer messageId="m3" isOutbound={false} />);
    const audio = container.querySelector("audio") as HTMLAudioElement;
    act(() => {
      audio.dispatchEvent(new Event("error"));
    });

    await waitFor(() => expect(screen.getByText(/Media unavailable/i)).toBeInTheDocument());
  });
});

describe("audio that the device does not play", () => {
  const playMock = () => window.HTMLMediaElement.prototype.play as unknown as ReturnType<typeof vi.fn>;

  function deviceTouches(answer: CanPlayTypeResult) {
    vi.spyOn(window.HTMLMediaElement.prototype, "canPlayType").mockReturnValue(answer);
  }

  function fetchAac() {

    const fetchMock = vi.fn(
      async (url: string, init?: RequestInit) =>
        ({ ok: true, status: 200, blob: async () => new Blob(["mp4"], { type: "audio/mp4" }) }) as Response,
    );
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  let create: ReturnType<typeof vi.fn>;
  let revoke: ReturnType<typeof vi.fn>;

  beforeAll(() => {
    create = vi.fn(() => "blob:http://localhost/aac-1");
    revoke = vi.fn();
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: create });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: revoke });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    create.mockClear();
    revoke.mockClear();
    notice.mockClear();
    playMock().mockReset();
    playMock().mockResolvedValue(undefined);
  });

  it("ogg on a device that doesn't touch: the 1st touch searches for ?format=aac and plays for blob:, revoked when unmounting", async () => {
    deviceTouches("");
    const fetchMock = fetchAac();
    const { container, unmount } = render(
      <AudioPlayer messageId="m3" isOutbound={false} mime="audio/ogg; codecs=opus" />,
    );
    const audio = container.querySelector("audio") as HTMLAudioElement;

    await waitFor(() => expect(audio.getAttribute("src")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: /Play audio/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/v1/messages/m3/media?formato=aac");
    await waitFor(() => expect(audio.src).toBe("blob:http://localhost/aac-1"));
    expect(await screen.findByRole("button", { name: /Pause/i })).toBeInTheDocument();

    unmount();
    expect(revoke).toHaveBeenCalledWith("blob:http://localhost/aac-1");
  });

  it("ogg never reaches <audio>, not even in the first commit (before the effect decides)", async () => {
    deviceTouches("");
    const recorded: string[] = [];
    const original = Element.prototype.setAttribute;
    vi.spyOn(Element.prototype, "setAttribute").mockImplementation(function (
      this: Element,
      name: string,
      value: string,
    ) {
      if (this.tagName === "AUDIO" && name === "src") recorded.push(value);
      return original.call(this, name, value);
    });
    const { container } = render(
      <AudioPlayer messageId="m3" isOutbound={false} mime="audio/ogg; codecs=opus" />,
    );
    await waitFor(() => expect(container.querySelector("audio")).not.toBeNull());
    expect(recorded).toEqual([]);
  });

  it("device that rings: never calls fetch and uses the usual route", async () => {
    deviceTouches("probably");
    const fetchMock = fetchAac();
    const { container } = render(<AudioPlayer messageId="m3" isOutbound={false} mime="audio/ogg" />);
    fireEvent.click(screen.getByRole("button", { name: /Play audio/i }));
    await screen.findByRole("button", { name: /Pause/i });
    expect(fetchMock).not.toHaveBeenCalled();
    expect((container.querySelector("audio") as HTMLAudioElement).getAttribute("src")).toBe(
      "/api/v1/messages/m3/media",
    );
  });

  it("canPlayType lied: <audio> error turns on conversion ONCE instead of 'unavailable'", async () => {
    deviceTouches("maybe");
    const fetchMock = fetchAac();
    const { container } = render(<AudioPlayer messageId="m3" isOutbound={false} mime="audio/ogg" />);
    const audio = container.querySelector("audio") as HTMLAudioElement;
    act(() => {
      audio.dispatchEvent(new Event("error"));
    });
    expect(screen.queryByText(/Media unavailable/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Play audio/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    act(() => {
      audio.dispatchEvent(new Event("error"));
    });
    await waitFor(() => expect(screen.getByText(/Media unavailable/i)).toBeInTheDocument());
  });

  it("conversion in progress: the button says to wait and the 2nd press does not ask for another", async () => {
    deviceTouches("");
    let deliver!: (r: Response) => void;
    const fetchMock = vi.fn(() => new Promise<Response>((r) => (deliver = r)));
    vi.stubGlobal("fetch", fetchMock);
    render(<AudioPlayer messageId="m3" isOutbound={false} mime="audio/ogg" />);
    const button = screen.getByRole("button", { name: /Play audio/i });

    fireEvent.click(button);
    await waitFor(() => expect(button).toHaveAttribute("aria-busy", "true"));
    fireEvent.click(button);
    fireEvent.click(button);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      deliver({ ok: true, status: 200, blob: async () => new Blob(["mp4"]) } as Response);
    });
    expect(await screen.findByRole("button", { name: /Pause/i })).not.toHaveAttribute("aria-busy", "true");
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("many conversions (429): warns and lets you try again, without 'unavailable'", async () => {
    deviceTouches("");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("{}", { status: 429 }))
      .mockResolvedValueOnce({ ok: true, status: 200, blob: async () => new Blob(["mp4"]) } as Response);
    vi.stubGlobal("fetch", fetchMock);
    render(<AudioPlayer messageId="m3" isOutbound={false} mime="audio/ogg" />);

    fireEvent.click(screen.getByRole("button", { name: /Play audio/i }));
    await waitFor(() => expect(notice).toHaveBeenCalledWith("Too many audio conversions in a row. Try again in a minute."));
    expect(screen.queryByText(/Media unavailable/i)).not.toBeInTheDocument();

    const button = await screen.findByRole("button", { name: /Play audio/i });
    await waitFor(() => expect(button).not.toHaveAttribute("aria-busy", "true"));
    fireEvent.click(button);
    expect(await screen.findByRole("button", { name: /Pause/i })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("converter busy (503): same wait warning, without 'unavailable'", async () => {
    deviceTouches("");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
    render(<AudioPlayer messageId="m3" isOutbound={false} mime="audio/ogg" />);
    fireEvent.click(screen.getByRole("button", { name: /Play audio/i }));
    await waitFor(() => expect(notice).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/Media unavailable/i)).not.toBeInTheDocument();
  });

  it("browser that plays ogg for sure: broken media is 'unavailable' right away, no conversion", async () => {


    vi.spyOn(window.HTMLMediaElement.prototype, "canPlayType").mockImplementation((type: string) =>
      /codecs="?opus/.test(type) ? "probably" : "maybe",
    );
    const fetchMock = fetchAac();
    const { container } = render(<AudioPlayer messageId="m3" isOutbound={false} mime="audio/ogg" />);
    const audio = container.querySelector("audio") as HTMLAudioElement;
    act(() => {
      audio.dispatchEvent(new Event("error"));
    });
    await waitFor(() => expect(screen.getByText(/Media unavailable/i)).toBeInTheDocument());
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("conversion failed on server: unavailable, not trying to play", async () => {
    deviceTouches("");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 502 })));
    render(<AudioPlayer messageId="m3" isOutbound={false} mime="audio/ogg" />);
    fireEvent.click(screen.getByRole("button", { name: /Play audio/i }));
    await waitFor(() => expect(screen.getByText(/Media unavailable/i)).toBeInTheDocument());
    expect(create).not.toHaveBeenCalled();
  });

  it("internal note audio (own src) does not enter the conversion", async () => {
    deviceTouches("");
    const fetchMock = fetchAac();
    const { container } = render(
      <AudioPlayer messageId="n1" isOutbound={false} mime="audio/ogg" src="/api/v1/notes/x/media" />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Play audio/i }));
    await screen.findByRole("button", { name: /Pause/i });
    expect(fetchMock).not.toHaveBeenCalled();
    expect((container.querySelector("audio") as HTMLAudioElement).getAttribute("src")).toBe(
      "/api/v1/notes/x/media",
    );
  });

  it("play() refused (Safari outside gesture): button returns to 'Play' for 2nd press", async () => {
    playMock().mockRejectedValue(new DOMException("not allowed", "NotAllowedError"));
    render(<AudioPlayer messageId="m3" isOutbound={false} />);
    fireEvent.click(screen.getByRole("button", { name: /Play audio/i }));
    await waitFor(() => expect(playMock()).toHaveBeenCalled());
    expect(await screen.findByRole("button", { name: /Play audio/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Pause/i })).not.toBeInTheDocument();
  });
});
