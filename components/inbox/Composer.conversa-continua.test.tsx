import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ApiError } from "@/lib/api/types";

type Translator = (text: string) => string;

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => ((textLocal: string) => textLocal) as Translator }));

const { sendMutate, noteMutate, erroDoEnvio: errorOfSending } = vi.hoisted(() => ({
  sendMutate: vi.fn(),
  noteMutate: vi.fn(),
  erroDoEnvio: { valor: null as unknown },
}));

vi.mock("@/hooks/inbox/useSendMessage", () => ({
  useSendMessage: () => ({
    mutate: (entry: unknown, options?: { onError?: (e: unknown) => void }) => {
      sendMutate(entry);
      if (errorOfSending.valor) options?.onError?.(errorOfSending.valor);
    },
    isPending: false,
  }),
}));
vi.mock("@/hooks/inbox/useCreateNote", () => ({
  useCreateNote: () => ({ mutate: noteMutate, isPending: false }),
}));
vi.mock("@/hooks/inbox/useUploadMedia", () => ({
  useUploadMedia: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useRascunhoAssistido", () => ({
  useRascunhoAssistido: () => ({ sugestao: null, invalidar: () => {} }),
}));
vi.mock("@/components/inbox/composer/DraftReplyButton", () => ({ DraftReplyButton: () => null }));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({
  useAssignableMembers: () => ({ data: [] }),
}));
vi.mock("@/hooks/inbox/useMessageTemplates", () => ({
  useMessageTemplates: () => ({ data: [], isLoading: false }),
  useGruposDeRespostas: () => ({ data: [] }),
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
vi.mock("@/components/inbox/composer/ReplyReviewPanel", () => ({
  ReplyReviewPanel: ({ disabled }: { disabled?: boolean }) => (
    <div data-testid="reply-review-panel" data-disabled={String(!!disabled)} />
  ),
}));
vi.mock("@/components/inbox/composer/TemplateMenu", () => ({
  resolveSlash: () => ({ open: false, query: "" }),
  TemplateMenu: () => null,
}));
vi.mock("@/components/inbox/composer/MentionMenu", () => ({
  resolverMencao: () => null,
  opcoesDeMencao: () => [],
  MentionMenu: () => null,
}));
vi.mock("@/components/inbox/composer/AttachMenu", () => ({ AttachMenu: () => null }));
vi.mock("@/components/inbox/composer/AttachmentPreviewDialog", () => ({
  AttachmentPreviewDialog: () => null,
}));
vi.mock("@/components/inbox/composer/ContactPickerDialog", () => ({
  ContactPickerDialog: () => null,
}));
vi.mock("@/components/inbox/composer/AudioRecorder", () => ({ AudioRecorder: () => null }));
vi.mock("@/components/inbox/composer/EmojiButton", () => ({ EmojiButton: () => null }));

import { Composer } from "./Composer";

const CONVERSATION = "conv-1";
const CONVERSATION_NEW = "conv-nova";

function rejectionWithContinues(nameLocal: string | null, own = false) {
  return new ApiError(
    409,
    "conversa_em_numero_de_outro_atendente",
    {
      channel_session_id: "sessao-do-colega",
      conversa_que_continua: { id: CONVERSATION_NEW, nome: nameLocal, propria: own },
    },
    "req-3732",
    "Esta conversa está no número de outro atendente.",
  );
}

function renderComposer(onOpenConversation: (id: string) => void = vi.fn()) {
  const view = render(
    <Composer conversationId={CONVERSATION} onAbrirConversa={onOpenConversation} />,
  );
  return { ...view, onAbrirConversa: onOpenConversation };
}

beforeEach(() => {
  sendMutate.mockReset();
  noteMutate.mockReset();
  errorOfSending.valor = null;
});

describe("#3732 — send rejection leads to the continuing conversation", () => {
  it("⭐ The banner states where to go and its button opens the new conversation", async () => {
    errorOfSending.valor = rejectionWithContinues("Bruno Vendedor");
    const { onAbrirConversa: onOpenConversationLocal } = renderComposer();

    const field = screen.getByLabelText("Message") as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: "bom dia" } });
    await userEvent.click(screen.getByLabelText("Send"));

    expect(sendMutate).toHaveBeenCalledTimes(1);
    const banner = screen.getByTestId("conversa-continua-em-outro-numero");
    expect(banner).toHaveTextContent("on Bruno Vendedor's number");
    expect(banner).toHaveTextContent("Open that conversation to reply.");

    await userEvent.click(screen.getByRole("button", { name: "Open the conversation" }));
    expect(onOpenConversationLocal).toHaveBeenCalledWith(CONVERSATION_NEW);
  });

  it("The box stays LOCKED while the banner is present", async () => {
    errorOfSending.valor = rejectionWithContinues("Ana Vendedora", true);
    renderComposer();

    const fieldLocal = screen.getByLabelText("Message") as HTMLTextAreaElement;
    fireEvent.change(fieldLocal, { target: { value: "bom dia" } });
    await userEvent.click(screen.getByLabelText("Send"));

    expect(screen.getByLabelText("Message")).toBeDisabled();
    expect(screen.getByLabelText("Send")).toBeDisabled();

    expect(screen.getByTestId("conversa-continua-em-outro-numero")).toHaveTextContent(
      "This conversation continues on your number, in another conversation with the same contact.",
    );
  });

  it("CONTROL: rejection without a continuing conversation mounts no banner", async () => {
    errorOfSending.valor = new ApiError(
      409,
      "conversa_em_numero_de_outro_atendente",
      { channel_session_id: "sessao-do-colega" },
      "req-3732",
      "Esta conversa está no número de outro atendente.",
    );
    renderComposer();

    const fieldLocal2 = screen.getByLabelText("Message") as HTMLTextAreaElement;
    fireEvent.change(fieldLocal2, { target: { value: "bom dia" } });
    await userEvent.click(screen.getByLabelText("Send"));

    expect(screen.queryByTestId("conversa-continua-em-outro-numero")).toBeNull();
    expect(screen.getByLabelText("Message")).not.toBeDisabled();
  });
});
