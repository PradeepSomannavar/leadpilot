import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const sendMock = vi.fn();
const createNoteMock = vi.fn();
const uploadMock = vi.fn();

const UPLOAD_OF_NOTE = {
  storage_path: "org-1/conv-1/note-abc.png",
  media_mime: "image/png",
  media_size_bytes: 3,
  kind: "image" as const,
};

vi.mock("@/hooks/inbox/useSendMessage", () => ({
  useSendMessage: () => ({ mutate: sendMock, isPending: false }),
}));
vi.mock("@/hooks/inbox/useCreateNote", () => ({
  useCreateNote: () => ({ mutate: createNoteMock, isPending: false }),
}));
vi.mock("@/hooks/inbox/useUploadMedia", () => ({
  useUploadMedia: () => ({ mutateAsync: uploadMock, isPending: false }),
}));
vi.mock("@/hooks/inbox/useMessageTemplates", () => ({

  useGruposDeRespostas: () => ({ data: [] }),
  useMessageTemplates: () => ({ data: [], isLoading: false }),
}));
vi.mock("@/hooks/inbox/useDraftReply", () => ({
  useDraftReply: () => ({ mutate: vi.fn(), isPending: false }),
}));

import { Composer } from "@/components/inbox/Composer";

function renderComposer() {
  const qc = new QueryClient();
  return render(
    <QueryClientProvider client={qc}>
      <Composer conversationId="conv-1" />
    </QueryClientProvider>,
  );
}


async function chooseFile(name: string, type: string) {
  fireEvent.click(screen.getByRole("button", { name: /Attach/i }));
  const input = document.querySelector('input[accept^="image"]') as HTMLInputElement;
  const file = new File([new Uint8Array([1, 2, 3])], name, { type: type });
  fireEvent.change(input, { target: { files: [file] } });
  return await screen.findByRole("dialog");
}

describe("Composer + internal note mode", () => {
  beforeEach(() => {
    sendMock.mockClear();
    createNoteMock.mockClear();
    uploadMock.mockClear();
    uploadMock.mockResolvedValue(UPLOAD_OF_NOTE);
  });

  it("reply mode (default): sends normally via useSendMessage", () => {
    renderComposer();
    fireEvent.change(screen.getByLabelText(/Message/i), { target: { value: "oi cliente" } });
    fireEvent.click(screen.getByRole("button", { name: /^Send$/i }));

    expect(sendMock).toHaveBeenCalledWith(
      expect.objectContaining({ conversation_id: "conv-1", body: "oi cliente", type: "text" }),
      expect.anything(),
    );
    expect(createNoteMock).not.toHaveBeenCalled();
  });

  it("cleans the input at submission time, without waiting for onSuccess from the API", () => {
    sendMock.mockImplementation(() => {

    });
    renderComposer();
    const input = screen.getByLabelText(/Message/i);
    fireEvent.change(input, { target: { value: "oi cliente" } });
    fireEvent.click(screen.getByRole("button", { name: /^Send$/i }));

    expect(input).toHaveValue("");
  });

  it("switches to internal note mode: add draft/audio, change placeholder — and the ATTACHMENT STAYS", () => {
    renderComposer();
    expect(screen.getByRole("button", { name: /Attach/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Suggest reply/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Internal note/i }));

    expect(screen.getByRole("button", { name: /Attach/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Suggest reply/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Record audio/i })).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText(/Internal note/i)).toBeInTheDocument();
  });

  it("internal note mode: send calls useCreateNote and DOES NOT useSendMessage", () => {
    renderComposer();
    fireEvent.click(screen.getByRole("button", { name: /Internal note/i }));

    fireEvent.change(screen.getByPlaceholderText(/Internal note/i), { target: { value: "cliente ligou reclamando" } });
    fireEvent.click(screen.getByRole("button", { name: /^Send$/i }));

    expect(createNoteMock).toHaveBeenCalledWith(
      expect.objectContaining({ conversation_id: "conv-1", body: "cliente ligou reclamando" }),
      expect.anything(),
    );
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("ATTACHMENT in NOTE mode: upload to notes/media + useCreateNote — and does NOT go to the client", async () => {
    renderComposer();
    fireEvent.click(screen.getByRole("button", { name: /Internal note/i }));
    const dialog = await chooseFile("print.png", "image/png");

    fireEvent.click(within(dialog).getByRole("button", { name: /^Send$/i }));

    await waitFor(() =>
      expect(uploadMock).toHaveBeenCalledWith(expect.objectContaining({ conversationId: "conv-1", destino: "nota" })),
    );
    await waitFor(() =>
      expect(createNoteMock).toHaveBeenCalledWith(
        expect.objectContaining({
          conversation_id: "conv-1",
          body: "",
          anexo: {
            storage_path: "org-1/conv-1/note-abc.png",
            media_mime: "image/png",
            media_size_bytes: 3,
          },
        }),
        expect.anything(),
      ),
    );

    expect(sendMock).not.toHaveBeenCalled();
  });

  it("ATTACHMENT in REPLY mode: media upload + useSendMessage — the same behavior as before", async () => {
    renderComposer();
    const dialog = await chooseFile("foto.jpg", "image/jpeg");
    fireEvent.change(within(dialog).getByLabelText(/Caption/i), { target: { value: "olha isso" } });

    fireEvent.click(within(dialog).getByRole("button", { name: /^Send$/i }));

    await waitFor(() =>
      expect(uploadMock).toHaveBeenCalledWith(
        expect.objectContaining({ conversationId: "conv-1", destino: "mensagem" }),
      ),
    );
    await waitFor(() =>
      expect(sendMock).toHaveBeenCalledWith(
        expect.objectContaining({
          conversation_id: "conv-1",
          type: "image",
          body: "olha isso",
          media_storage_path: "org-1/conv-1/note-abc.png",
        }),
        expect.anything(),
      ),
    );
    expect(createNoteMock).not.toHaveBeenCalled();
  });

  it("chosen in NOTE and then sent in REPLY: continues note — the destination is that of the CHOICE", async () => {
    renderComposer();
    fireEvent.click(screen.getByRole("button", { name: /Internal note/i }));
    const dialog = await chooseFile("print.png", "image/png");

    const buttonResponder = [...document.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Reply",
    );
    expect(buttonResponder, "o toggle Responder existe, escondido pelo modal").toBeTruthy();
    fireEvent.click(buttonResponder!);

    fireEvent.click(within(dialog).getByRole("button", { name: /^Send$/i }));

    await waitFor(() => expect(createNoteMock).toHaveBeenCalled());
    expect(uploadMock).toHaveBeenCalledWith(expect.objectContaining({ conversationId: "conv-1", destino: "nota" }));
    expect(sendMock).not.toHaveBeenCalled();
  });
});
