import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const uploadMock = vi.fn(
  async (args: { conversationId: string; file: File | Blob; filename?: string; notaDeVoz?: boolean }) => ({
    storage_path: "org/conv/out-a.ogg",
    media_mime: "audio/ogg",
    media_size_bytes: 5,
    kind: "audio" as const,
  }),
);
const sendMock = vi.fn();
vi.mock("@/hooks/inbox/useUploadMedia", () => ({
  useUploadMedia: () => ({ mutateAsync: uploadMock, isPending: false }),
}));
vi.mock("@/hooks/inbox/useSendMessage", () => ({
  useSendMessage: () => ({ mutate: sendMock, isPending: false }),
}));

import { AudioRecorder } from "@/components/inbox/composer/AudioRecorder";

class FakeRecorder {
  static instances: FakeRecorder[] = [];
  static isTypeSupported: (mime: string) => boolean = () => true;
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  state = "inactive";
  mimeType = "audio/webm;codecs=opus";
  constructor(stream: unknown, opts?: { mimeType?: string }) {
    if (opts?.mimeType) this.mimeType = opts.mimeType;
    FakeRecorder.instances.push(this);
  }
  start() {
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob([new Uint8Array([1, 2])], { type: this.mimeType }) });
    this.onstop?.();
  }
}

let trackStopMock: ReturnType<typeof vi.fn>;

describe("AudioRecorder", () => {
  beforeEach(() => {
    uploadMock.mockClear();
    sendMock.mockClear();
    FakeRecorder.instances = [];
    trackStopMock = vi.fn();
    vi.stubGlobal("MediaRecorder", FakeRecorder as unknown as typeof MediaRecorder);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: trackStopMock }] })),
      },
    });
  });

  it("stops a late microphone permission result after unmount without uploading", async () => {
    let resolve!: (value: MediaStream) => void;
    vi.mocked(navigator.mediaDevices.getUserMedia).mockReturnValue(
      new Promise<MediaStream>((r) => {
        resolve = r;
      }),
    );
    const view = render(<AudioRecorder conversationId="conv-1" />);
    fireEvent.click(screen.getByRole("button", { name: /Record audio/i }));
    view.unmount();
    await act(async () => {
      resolve({ getTracks: () => [{ stop: trackStopMock }] } as unknown as MediaStream);
    });
    expect(trackStopMock).toHaveBeenCalledOnce();
    expect(FakeRecorder.instances).toHaveLength(0);
    expect(uploadMock).not.toHaveBeenCalled();
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("mic starts recording and shows timer + cancel", async () => {
    render(<AudioRecorder conversationId="conv-1" />);
    fireEvent.click(screen.getByRole("button", { name: /Record audio/i }));
    expect(await screen.findByRole("button", { name: /Cancel recording/i })).toBeInTheDocument();
    expect(screen.getByText(/0:0\d/)).toBeInTheDocument();
  });

  it("send to recording, upload the blob with real mime and send type audio", async () => {
    render(<AudioRecorder conversationId="conv-1" />);
    fireEvent.click(screen.getByRole("button", { name: /Record audio/i }));
    await screen.findByRole("button", { name: /Send audio/i });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Send audio/i }));
    });
    await waitFor(() => expect(uploadMock).toHaveBeenCalled());
    const arg = uploadMock.mock.calls[0]![0] as { file: Blob };
    expect(arg.file.type).toContain("audio/");
    await waitFor(() =>
      expect(sendMock).toHaveBeenCalledWith(
        expect.objectContaining({ type: "audio", media_storage_path: "org/conv/out-a.ogg" }),
        expect.anything(),
      ),
    );
  });

  it("cancel discard without upload", async () => {
    render(<AudioRecorder conversationId="conv-1" />);
    fireEvent.click(screen.getByRole("button", { name: /Record audio/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Cancel recording/i }));
    expect(uploadMock).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /Record audio/i })).toBeInTheDocument();
  });

  it("dismounting during recording frees up the microphone", async () => {
    const { unmount } = render(<AudioRecorder conversationId="conv-1" />);
    fireEvent.click(screen.getByRole("button", { name: /Record audio/i }));
    await screen.findByRole("button", { name: /Cancel recording/i });
    expect(trackStopMock).not.toHaveBeenCalled();
    unmount();
    expect(trackStopMock).toHaveBeenCalled();
  });

  it("clicking send twice quickly doesn't break and goes up only once", async () => {
    render(<AudioRecorder conversationId="conv-1" />);
    fireEvent.click(screen.getByRole("button", { name: /Record audio/i }));
    const sendBtn = await screen.findByRole("button", { name: /Send audio/i });
    await act(async () => {
      expect(() => {
        fireEvent.click(sendBtn);
        fireEvent.click(sendBtn);
      }).not.toThrow();
    });
    await waitFor(() => expect(uploadMock).toHaveBeenCalledTimes(1));
  });

  it("iPhone: mp4 uploads as ptt.m4a and marked as voice note", async () => {
    vi.stubGlobal(
      "MediaRecorder",
      class extends FakeRecorder {
        static isTypeSupported = () => false;
        mimeType = "audio/mp4";
      } as unknown as typeof MediaRecorder,
    );
    render(<AudioRecorder conversationId="conv-1" />);
    fireEvent.click(screen.getByRole("button", { name: /Record audio/i }));
    const send = await screen.findByRole("button", { name: /Send audio/i });
    await act(async () => {
      fireEvent.click(send);
    });
    await waitFor(() => expect(uploadMock).toHaveBeenCalled());
    expect(uploadMock.mock.calls[0]![0]).toMatchObject({ filename: "ptt.m4a", notaDeVoz: true });
  });

  it("Chrome: webm remains ptt.webm, also marked as voice note", async () => {
    vi.stubGlobal(
      "MediaRecorder",
      class extends FakeRecorder {
        static isTypeSupported = (m: string) => m.includes("webm");
      } as unknown as typeof MediaRecorder,
    );
    render(<AudioRecorder conversationId="conv-1" />);
    fireEvent.click(screen.getByRole("button", { name: /Record audio/i }));
    const send = await screen.findByRole("button", { name: /Send audio/i });
    await act(async () => {
      fireEvent.click(send);
    });
    await waitFor(() => expect(uploadMock).toHaveBeenCalled());
    expect(uploadMock.mock.calls[0]![0]).toMatchObject({ filename: "ptt.webm", notaDeVoz: true });
  });
});
