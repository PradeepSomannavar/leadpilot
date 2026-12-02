import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";

const deps = vi.hoisted(() => ({
  uploadMutateAsync: vi.fn(),
  sendMutate: vi.fn(),
  noteMutate: vi.fn(),
}));

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));

vi.mock("@/hooks/inbox/useSendMessage", () => ({
  useSendMessage: () => ({ mutate: deps.sendMutate, isPending: false }),
}));
vi.mock("@/hooks/inbox/useCreateNote", () => ({
  useCreateNote: () => ({ mutate: deps.noteMutate, isPending: false }),
}));
vi.mock("@/hooks/inbox/useUploadMedia", () => ({
  useUploadMedia: () => ({ mutateAsync: deps.uploadMutateAsync, isPending: false }),
}));
vi.mock("@/hooks/inbox/useRascunhoAssistido", () => ({
  useRascunhoAssistido: () => ({ sugestao: undefined, invalidar: () => {} }),
}));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({
  useAssignableMembers: () => ({ data: [] }),
}));
vi.mock("@/hooks/inbox/useMessageTemplates", () => ({
  useGruposDeRespostas: () => ({ data: [] }),
  useMessageTemplates: () => ({ data: [] }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

vi.mock("@/lib/inbox/clipboard-image", () => ({ imagemDoClipboard: vi.fn(() => null) }));
vi.mock("@/lib/notifications/mentions", () => ({
  embutirMencoes: vi.fn((body: string) => body),
  podarMencoesDaEdicao: vi.fn((_before: string, _after: string, m: unknown) => m),
  podarMencoes: vi.fn((_text: string, m: unknown) => m),
  resolverMencao: vi.fn(() => null),
}));
vi.mock("@/lib/messaging/contact-card", () => ({ resolveSharedContact: vi.fn() }));

vi.mock("@/components/inbox/composer/AttachMenu", () => ({
  AttachMenu: ({ onPick }: { onPick: (files: File[]) => void }) => (
    <input
      type="file"
      aria-label="Anexar arquivo do botão"
      onChange={(e) => {
        const filesLocal = Array.from(e.target.files ?? []);
        if (filesLocal.length) onPick(filesLocal);
      }}
    />
  ),
}));

vi.mock("@/components/inbox/composer/AttachmentPreviewDialog", () => ({
  AttachmentPreviewDialog: ({
    files,
    notaInterna: noteInternal,
    onSend,
  }: {
    files: File[];
    notaInterna?: boolean;
    onSend: (caption: string) => void;
  }) => {
    if (!files.length) return null;
    return (
      <div data-testid="previa">
        <span data-testid="previa-destino">{noteInternal ? "nota" : "mensagem"}</span>
        {files.map((f) => (
          <span key={f.name} data-testid="previa-arquivo">
            {f.name}
          </span>
        ))}
        <button type="button" onClick={() => onSend("")}>
          Send attachment
        </button>
      </div>
    );
  },
}));

vi.mock("@/components/inbox/composer/ReplyReviewPanel", () => ({ ReplyReviewPanel: () => null }));
vi.mock("@/components/inbox/composer/DraftReplyButton", () => ({ DraftReplyButton: () => null }));
vi.mock("@/components/inbox/composer/TemplateMenu", () => ({
  resolveSlash: () => ({ open: false, query: "" }),
  TemplateMenu: () => null,
}));
vi.mock("@/components/inbox/composer/MentionMenu", () => ({
  resolverMencao: () => null,
  opcoesDeMencao: () => [],
  MentionMenu: () => null,
}));
vi.mock("@/components/inbox/composer/ContactPickerDialog", () => ({
  ContactPickerDialog: () => null,
}));
vi.mock("@/components/inbox/composer/AudioRecorder", () => ({ AudioRecorder: () => null }));
vi.mock("@/components/inbox/composer/EmojiButton", () => ({ EmojiButton: () => null }));
vi.mock("@/components/inbox/composer/BarraDeRecursos", () => ({ BarraDeRecursos: () => null }));

import { Composer } from "./Composer";

function renderComposer(props: Partial<ComponentProps<typeof Composer>> = {}) {
  return render(<Composer conversationId="conv-1" contactName="Rafael" {...props} />);
}

const fileOf = (nameLocal: string, typeLocal = "application/pdf") =>
  new File(["conteudo do arquivo"], nameLocal, { type: typeLocal });

const area = () => screen.getByTestId("composer");
const highlight = () => screen.queryByTestId("arraste-de-arquivo");

function dragFile(targetLocal: HTMLElement = area()) {
  fireEvent.dragEnter(targetLocal, { dataTransfer: { types: ["Files"] } });
  return fireEvent.dragOver(targetLocal, { dataTransfer: { types: ["Files"] } });
}

function dropLocal(targetLocal2: HTMLElement, filesLocal2: File[]) {
  return fireEvent.drop(targetLocal2, { dataTransfer: { types: ["Files"], files: filesLocal2 } });
}

async function pathOfPreview() {
  const destination = screen.getByTestId("previa-destino").textContent;
  const filesLocal3 = screen.getAllByTestId("previa-arquivo").map((n) => n.textContent);
  await userEvent.click(screen.getByText("Send attachment"));
  const sending = deps.uploadMutateAsync.mock.calls[0]?.[0] as
    | { conversationId: string; file: File; destino: string }
    | undefined;
  return {
    previa: { destino: destination, arquivos: filesLocal3 },
    envio: sending ? { conversationId: sending.conversationId, nome: sending.file.name, destino: sending.destino } : null,
  };
}

beforeEach(() => {
  deps.uploadMutateAsync.mockReset();
  deps.sendMutate.mockReset();
  deps.noteMutate.mockReset();
  deps.uploadMutateAsync.mockResolvedValue({
    storage_path: "conv-1/contrato.pdf",
    media_mime: "application/pdf",
    media_size_bytes: 17,
    kind: "document",
  });
});

describe("Drop uses the SAME attachment function as the button", () => {
  it("⭐ Clicking and dropping produce the same preview and upload", async () => {
    const fileLocal = fileOf("contrato.pdf");

    const byButton = renderComposer();
    fireEvent.change(screen.getByLabelText("Anexar arquivo do botão"), {
      target: { files: [fileLocal] },
    });
    const pathOfButton = await pathOfPreview();
    byButton.unmount();
    deps.uploadMutateAsync.mockClear();

    renderComposer();
    dragFile();
    dropLocal(area(), [fileLocal]);
    const pathOfDrop = await pathOfPreview();

    expect(pathOfDrop).toEqual(pathOfButton);
    expect(pathOfDrop.previa).toEqual({ destino: "mensagem", arquivos: ["contrato.pdf"] });
    expect(pathOfDrop.envio).toEqual({
      conversationId: "conv-1",
      nome: "contrato.pdf",
      destino: "mensagem",
    });
    expect(deps.uploadMutateAsync).toHaveBeenCalledTimes(1);
  });

  it("In INTERNAL NOTE mode, dropping uses the note route like the button", async () => {
    renderComposer({ initialMode: "note" });
    dropLocal(area(), [fileOf("print.png", "image/png")]);

    expect(screen.getByTestId("previa-destino").textContent).toBe("nota");
    await userEvent.click(screen.getByText("Send attachment"));
    expect(deps.uploadMutateAsync.mock.calls[0]![0]).toMatchObject({
      conversationId: "conv-1",
      destino: "nota",
    });
  });

  it("Several files dropped together enter the same queue in order", async () => {
    renderComposer();
    dropLocal(area(), [fileOf("a.pdf"), fileOf("b.pdf")]);

    expect(screen.getAllByTestId("previa-arquivo").map((n) => n.textContent)).toEqual([
      "a.pdf",
      "b.pdf",
    ]);
  });
});

describe("A locked conversation does not accept drops", () => {
  it("⭐ Box locked until TAKEOVER: dropping neither opens a preview nor uploads bytes", () => {
    renderComposer({ aguardandoAssumir: true });

    dragFile();
    expect(highlight()).toBeNull();

    dropLocal(area(), [fileOf("contrato.pdf")]);

    expect(screen.queryByTestId("previa")).toBeNull();
    expect(deps.uploadMutateAsync).not.toHaveBeenCalled();
    expect(deps.sendMutate).not.toHaveBeenCalled();
    expect(deps.noteMutate).not.toHaveBeenCalled();
  });

  it("CONTROL: the same screen after takeover accepts the same drop", async () => {
    renderComposer({ aguardandoAssumir: false });
    dropLocal(area(), [fileOf("contrato.pdf")]);

    expect(screen.getByTestId("previa-arquivo").textContent).toBe("contrato.pdf");
    await userEvent.click(screen.getByText("Send attachment"));
    expect(deps.uploadMutateAsync).toHaveBeenCalledTimes(1);
  });

  it("⭐ A closed 24h window blocks drops in REPLY mode but allows them in NOTE mode", () => {
    const response = renderComposer({ janelaFechada: "A janela de 24h está fechada." });
    dropLocal(area(), [fileOf("contrato.pdf")]);
    expect(screen.queryByTestId("previa")).toBeNull();
    expect(deps.uploadMutateAsync).not.toHaveBeenCalled();
    response.unmount();

    renderComposer({ janelaFechada: "A janela de 24h está fechada.", initialMode: "note" });
    dropLocal(area(), [fileOf("contrato.pdf")]);
    expect(screen.getByTestId("previa-destino").textContent).toBe("nota");
  });
});

describe("dragover prevents default — otherwise the browser opens the file", () => {
  it("⭐ File dragover is canceled instead of opening a PDF in the conversation tab", () => {
    renderComposer();

    expect(dragFile()).toBe(false);
  });

  it("CONTROL: dragging TEXT is not canceled — the browser retains ownership of the gesture", () => {
    renderComposer();
    const notCanceled = fireEvent.dragOver(area(), {
      dataTransfer: { types: ["text/plain"] },
    });
    expect(notCanceled).toBe(true);
  });

  it("With the box locked, default is also canceled: rejecting an attachment does not mean navigating", () => {
    renderComposer({ aguardandoAssumir: true });
    expect(dragFile()).toBe(false);
  });
});

describe("Area highlighting with `dragenter`/`dragleave` firing on children", () => {
  it("⭐ dragleave over a child does NOT clear highlighting; actually leaving does", () => {
    renderComposer();

    fireEvent.dragEnter(area(), { dataTransfer: { types: ["Files"] } });
    expect(highlight()).not.toBeNull();

    fireEvent.dragEnter(screen.getByLabelText("Message"), {
      dataTransfer: { types: ["Files"] },
    });
    fireEvent.dragLeave(area(), { dataTransfer: { types: ["Files"] } });
    expect(highlight(), "o realce piscou ao passar sobre o campo").not.toBeNull();

    fireEvent.dragLeave(area(), { dataTransfer: { types: ["Files"] } });
    expect(highlight()).toBeNull();
  });

  it("The highlight disappears when the file is dropped", () => {
    renderComposer();
    dragFile();
    expect(highlight()).not.toBeNull();

    dropLocal(area(), [fileOf("contrato.pdf")]);
    expect(highlight()).toBeNull();
  });

  it("Dragging text does not highlight the area", () => {
    renderComposer();
    fireEvent.dragEnter(area(), { dataTransfer: { types: ["text/plain"] } });
    expect(highlight()).toBeNull();
  });
});

describe("What dropping must NOT override", () => {
  it("Dropping text does not become an attachment", () => {
    renderComposer();
    const notCanceledLocal = fireEvent.drop(area(), {
      dataTransfer: { types: ["text/plain"], files: [] },
    });

    expect(notCanceledLocal).toBe(true);
    expect(screen.queryByTestId("previa")).toBeNull();
  });

  it("With a preview open, a second drop does not replace the operator's selection", () => {
    renderComposer();
    dropLocal(area(), [fileOf("escolhido.pdf")]);
    expect(screen.getByTestId("previa-arquivo").textContent).toBe("escolhido.pdf");

    dropLocal(area(), [fileOf("outro.pdf")]);

    expect(screen.getAllByTestId("previa-arquivo").map((n) => n.textContent)).toEqual([
      "escolhido.pdf",
    ]);
  });
});
