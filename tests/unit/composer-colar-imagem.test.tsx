import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const uploadResult = {
  storage_path: "org/conv/out-1.png",
  media_mime: "image/png",
  media_size_bytes: 3,
  kind: "image" as const,
};
const uploadMock = vi.fn(async () => uploadResult);
const sendMock = vi.fn();
const createNoteMock = vi.fn();

vi.mock("@/hooks/inbox/useUploadMedia", () => ({
  useUploadMedia: () => ({ mutateAsync: uploadMock, isPending: false }),
}));
vi.mock("@/hooks/inbox/useSendMessage", () => ({
  useSendMessage: () => ({ mutate: sendMock, isPending: false }),
}));
vi.mock("@/hooks/inbox/useCreateNote", () => ({
  useCreateNote: () => ({ mutate: createNoteMock, isPending: false }),
}));

import { Composer } from "@/components/inbox/Composer";
import { imagemDoClipboard } from "@/lib/inbox/clipboard-image";

const STAMP = new Date("2026-08-07T19:26:03.000Z");

function png(name = "image.png", bytes = [1, 2, 3], type = "image/png") {
  return new File([new Uint8Array(bytes)], name, { type: type });
}


function clipboard(opts: { files?: File[]; items?: unknown[]; texto?: string }) {
  return {
    files: opts.files ?? [],
    items:
      opts.items ??
      (opts.texto !== undefined ? [{ kind: "string", type: "text/plain", getAsFile: () => null }] : []),
    getData: () => opts.texto ?? "",
  } as unknown as DataTransfer;
}

function renderComposer(props: Partial<React.ComponentProps<typeof Composer>> = {}) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <Composer conversationId="conv-1" {...props} />
    </QueryClientProvider>,
  );
}

const field = () => screen.getByLabelText("Message");

describe("imagemDoClipboard", () => {
  it("find the image in `files` (Chrome in a screenshot)", () => {
    const r = imagemDoClipboard(clipboard({ files: [png()] }), STAMP);
    expect(r).not.toBeNull();
    expect(r!.type).toBe("image/png");
  });

  it("finds the image in `items` when `files` is empty (Firefox)", () => {
    const f = png();
    const dt = clipboard({ items: [{ kind: "file", type: "image/png", getAsFile: () => f }] });
    expect(imagemDoClipboard(dt, STAMP)).not.toBeNull();
  });

  it("returns null for text pasting — this is what preserves normal Ctrl+V", () => {
    expect(imagemDoClipboard(clipboard({ texto: "orçamento 300 mil" }), STAMP)).toBeNull();
  });

  it("returns null for file that is not an image", () => {
    const pdf = new File([new Uint8Array([1])], "contrato.pdf", { type: "application/pdf" });
    expect(imagemDoClipboard(clipboard({ files: [pdf] }), STAMP)).toBeNull();
  });

  it("returns null for 0 byte file instead of adding an empty one", () => {
    expect(imagemDoClipboard(clipboard({ files: [png("image.png", [])] }), STAMP)).toBeNull();
  });

  it("returns null when there is no clipboard", () => {
    expect(imagemDoClipboard(null, STAMP)).toBeNull();
  });

  it("names the print with time — every print arrives as 'image.png'", () => {
    const r = imagemDoClipboard(clipboard({ files: [png("image.png")] }), STAMP);
    expect(r!.name).toBe("imagem-colada-2026-08-07-19-26-03.png");
  });

  it("preserves the real name when the file has a", () => {
    const r = imagemDoClipboard(clipboard({ files: [png("orcamento-final.png")] }), STAMP);
    expect(r!.name).toBe("orcamento-final.png");
  });

  it("understands mime with parameter (image/png;charset=binary)", () => {
    const r = imagemDoClipboard(clipboard({ files: [png("image.png", [1], "image/png;charset=binary")] }), STAMP);
    expect(r).not.toBeNull();
  });
});

describe("Composer — paste image", () => {
  beforeEach(() => {
    uploadMock.mockClear();
    sendMock.mockClear();
    createNoteMock.mockClear();
  });

  it("pasting image opens the preview and sending triggers upload + send", async () => {
    renderComposer();
    fireEvent.paste(field(), { clipboardData: clipboard({ files: [png()] }) });

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Caption/i), { target: { value: "mirá esto" } });
    fireEvent.click(screen.getByRole("button", { name: /^Send$/i }));

    await waitFor(() => expect(uploadMock).toHaveBeenCalled());
    await waitFor(() =>
      expect(sendMock).toHaveBeenCalledWith(
        expect.objectContaining({ conversation_id: "conv-1", type: "image", body: "mirá esto" }),
        expect.anything(),
      ),
    );
  });

  it("pasting TEXT does not open preview and does not cancel paste from the browser", () => {
    renderComposer();
    const followed = fireEvent.paste(field(), { clipboardData: clipboard({ texto: "bom dia" }) });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(followed, "preventDefault aqui quebraria o Ctrl+V de texto").toBe(true);
  });

  it("in 'Internal note' paste image OPEN preview and go to useCreateNote — never for the client (#1863, F3)", async () => {
    renderComposer();
    fireEvent.click(screen.getByRole("button", { name: /Internal note/i }));
    const followed = fireEvent.paste(field(), { clipboardData: clipboard({ files: [png()] }) });

    expect(followed).toBe(false);
    const dialog = await screen.findByRole("dialog");

    fireEvent.click(within(dialog).getByRole("button", { name: /^Send$/i }));

    await waitFor(() =>
      expect(uploadMock).toHaveBeenCalledWith(expect.objectContaining({ conversationId: "conv-1", destino: "nota" })),
    );
    await waitFor(() =>
      expect(createNoteMock).toHaveBeenCalledWith(
        expect.objectContaining({ conversation_id: "conv-1", anexo: expect.objectContaining({ media_mime: "image/png" }) }),
        expect.anything(),
      ),
    );
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("with an attachment already in preview, pasting does not silently replace what the operator chose", async () => {
    renderComposer();
    fireEvent.click(screen.getByRole("button", { name: /Attach/i }));
    const inputDoc = document.querySelector('input[accept^=".pdf"]') as HTMLInputElement;
    const doc = new File([new Uint8Array([1])], "contrato-assinado.pdf", { type: "application/pdf" });
    fireEvent.change(inputDoc, { target: { files: [doc] } });

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("contrato-assinado.pdf")).toBeInTheDocument();

    fireEvent.paste(field(), { clipboardData: clipboard({ files: [png()] }) });

    expect(screen.getByText("contrato-assinado.pdf")).toBeInTheDocument();
  });

  it("Disabled composer ignores pasting", () => {
    renderComposer({ disabled: true });
    fireEvent.paste(field(), { clipboardData: clipboard({ files: [png()] }) });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("Composer — text entered during submission", () => {
  beforeEach(() => sendMock.mockClear());

  it("keeps the new draft when the previous answer confirms", () => {
    renderComposer();
    fireEvent.change(field(), { target: { value: "Primeira resposta" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(field()).toHaveValue("");
    fireEvent.change(field(), { target: { value: "Próxima resposta" } });
    const callbacks = sendMock.mock.calls[0]![1] as { onSuccess: () => void };
    act(() => callbacks.onSuccess());
    expect(field()).toHaveValue("Próxima resposta");
  });

  it("returns the failed response without deleting the new draft", () => {
    renderComposer();
    fireEvent.change(field(), { target: { value: "Primeira resposta" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    fireEvent.change(field(), { target: { value: "Próxima resposta" } });
    const callbacks = sendMock.mock.calls[0]![1] as { onError: () => void };
    act(() => callbacks.onError());
    expect(field()).toHaveValue("Primeira resposta\nPróxima resposta");
  });
});


vi.mock("@/hooks/auth/AuthProvider", () => ({
  usePermission: () => true,

  usePaisDaOrgAtiva: () => null,
}));
