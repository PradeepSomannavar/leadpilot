import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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

vi.mock("@/components/inbox/composer/AttachmentPreviewDialog", () => ({
  AttachmentPreviewDialog: ({
    files,
    onSend,
  }: {
    files: File[];
    onSend: (caption: string) => void;
  }) => {
    if (!files.length) return null;
    return (
      <div data-testid="previa">
        {files.map((f) => (
          <span key={f.name} data-testid="previa-arquivo">
            {f.name}
          </span>
        ))}
        <button type="button" onClick={() => onSend("")}>
          Enviar anexos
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

const fileLocal = (nameLocal: string) => new File(["conteudo"], nameLocal, { type: "application/pdf" });

async function chooseByMenu(container: HTMLElement, filesLocal: File[]) {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: /Attach/i }));
  await user.click(await screen.findByRole("button", { name: "Document" }));
  const input = container.querySelector<HTMLInputElement>('input[type="file"][accept*=".pdf"]')!;
  fireEvent.change(input, { target: { files: filesLocal } });
}

function renderComposer(props: Partial<ComponentProps<typeof Composer>> = {}) {
  return render(<Composer conversationId="conv-1" contactName="Rafael" {...props} />);
}

beforeEach(() => {
  deps.uploadMutateAsync.mockReset();
  deps.sendMutate.mockReset();
  deps.noteMutate.mockReset();
  deps.uploadMutateAsync.mockResolvedValue({
    storage_path: "conv-1/anexo.pdf",
    media_mime: "application/pdf",
    media_size_bytes: 17,
    kind: "document",
  });
  deps.sendMutate.mockImplementation((_payload: unknown, opts?: { onSuccess?: () => void }) =>
    opts?.onSuccess?.(),
  );
});

describe("The + button queues multiple composer attachments (#4364)", () => {
  it("⭐ Two chosen files BOTH enter the same preview and send sequentially", async () => {
    const { container } = renderComposer();

    await chooseByMenu(container, [fileLocal("contrato.pdf"), fileLocal("proposta.pdf")]);

    expect(screen.getAllByTestId("previa-arquivo").map((n) => n.textContent)).toEqual([
      "contrato.pdf",
      "proposta.pdf",
    ]);

    await userEvent.click(screen.getByRole("button", { name: "Enviar anexos" }));
    await waitFor(() => expect(deps.sendMutate).toHaveBeenCalledTimes(2));

    const sentItems = deps.uploadMutateAsync.mock.calls.map(
      ([entry]) => (entry as { file: File }).file.name,
    );
    expect(sentItems).toEqual(["contrato.pdf", "proposta.pdf"]);
  });

  it("Control: ONE file through the menu still produces one preview and one send", async () => {
    const { container } = renderComposer();

    await chooseByMenu(container, [fileLocal("unico.pdf")]);

    expect(screen.getAllByTestId("previa-arquivo").map((n) => n.textContent)).toEqual([
      "unico.pdf",
    ]);

    await userEvent.click(screen.getByRole("button", { name: "Enviar anexos" }));
    await waitFor(() => expect(deps.sendMutate).toHaveBeenCalledTimes(1));
    expect(deps.uploadMutateAsync).toHaveBeenCalledTimes(1);
  });
});
