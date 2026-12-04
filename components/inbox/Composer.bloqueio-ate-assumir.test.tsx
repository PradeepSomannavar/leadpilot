import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { composerBloqueadoAteAssumir } from "@/lib/inbox/bloqueio-ate-assumir";

type Translator = (text: string) => string;

const DICTIONARY: Record<string, { es: string }> = {
  Responder: { es: "Reply" },
  "Nota interna": { es: "Internal note" },
  Enviar: { es: "Send" },
  Mensagem: { es: "Mensaje" },
  "Assuma esta conversa para responder.": { es: "Asume esta conversación para responder." },
};

let language: "pt_BR" | "es" = "pt_BR";

vi.mock("@/hooks/i18n/useT", () => ({
  useT: () => ((textLocal: string) =>
    language === "pt_BR" ? textLocal : (DICTIONARY[textLocal]?.es ?? textLocal)) as Translator,
}));

const { sendMutate, noteMutate } = vi.hoisted(() => ({
  sendMutate: vi.fn(),
  noteMutate: vi.fn(),
}));

vi.mock("@/hooks/inbox/useSendMessage", () => ({
  useSendMessage: () => ({ mutate: sendMutate, isPending: false }),
}));
vi.mock("@/hooks/inbox/useCreateNote", () => ({
  useCreateNote: () => ({ mutate: noteMutate, isPending: false }),
}));
vi.mock("@/hooks/inbox/useUploadMedia", () => ({
  useUploadMedia: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useRascunhoAssistido", () => ({
  useRascunhoAssistido: () => ({ sugestao: { id: "d1", status: "pending" }, invalidar: () => {} }),
}));
vi.mock("@/components/inbox/composer/DraftReplyButton", () => ({
  DraftReplyButton: () => null,
}));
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

const ATTENDANT = "u1";
const OTHER = "u2";

function renderComposer(entry: {
  ligada: boolean | undefined;
  donoDaConversa: string | null;
}) {
  const waitingClaim = composerBloqueadoAteAssumir({
    ligada: entry.ligada,
    donoDaConversa: entry.donoDaConversa,
    atendenteId: ATTENDANT,
  });
  const view = render(
    <Composer
      conversationId="conv-1"
      contactName="Rafael Melgaço"
      aguardandoAssumir={waitingClaim}
    />,
  );
  return { ...view, aguardandoAssumir: waitingClaim };
}

beforeEach(() => {
  language = "pt_BR";
  sendMutate.mockReset();
  noteMutate.mockReset();
});

describe("The isolated rule: ORGANIZATION option × conversation owner", () => {
  it("Enabled + unowned conversation: blocks", () => {
    expect(
      composerBloqueadoAteAssumir({ ligada: true, donoDaConversa: null, atendenteId: ATTENDANT }),
    ).toBe(true);
  });

  it("Enabled + owned by ANOTHER attendant: blocks", () => {
    expect(
      composerBloqueadoAteAssumir({ ligada: true, donoDaConversa: OTHER, atendenteId: ATTENDANT }),
    ).toBe(true);
  });

  it("Enabled + owned by the current attendant: allows, as produced by takeover", () => {
    expect(
      composerBloqueadoAteAssumir({ ligada: true, donoDaConversa: ATTENDANT, atendenteId: ATTENDANT }),
    ).toBe(false);
  });

  it("DISABLED by default: allows in both states", () => {
    for (const owner of [null, OTHER, ATTENDANT]) {
      expect(
        composerBloqueadoAteAssumir({ ligada: false, donoDaConversa: owner, atendenteId: ATTENDANT }),
      ).toBe(false);
    }
    expect(
      composerBloqueadoAteAssumir({ ligada: undefined, donoDaConversa: null, atendenteId: ATTENDANT }),
    ).toBe(false);
  });

  it("Without an identified attendant, allows — falls back to existing behavior", () => {
    expect(
      composerBloqueadoAteAssumir({ ligada: true, donoDaConversa: null, atendenteId: null }),
    ).toBe(false);
  });
});

describe("Option ENABLED, conversation UNOWNED: the box accepts neither text nor sending", () => {
  it("The field is disabled, the banner explains and Enter does not send", async () => {
    renderComposer({ ligada: true, donoDaConversa: null });

    const field = screen.getByLabelText("Message") as HTMLTextAreaElement;
    expect(field).toBeDisabled();
    expect(screen.getByTestId("aviso-assumir")).toBeInTheDocument();

    await userEvent.type(field, "posso responder sem assumir?");
    expect(field.value).toBe("");

    fireEvent.change(field, { target: { value: "texto forçado" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await userEvent.click(screen.getByTestId("aviso-assumir"));

    expect(sendMutate).not.toHaveBeenCalled();
    expect(noteMutate).not.toHaveBeenCalled();
  });

  it("No enabled send button appears", async () => {
    renderComposer({ ligada: true, donoDaConversa: null });

    const send = screen.queryByLabelText("Send") as HTMLButtonElement | null;
    expect(send === null || send.disabled).toBe(true);
  });

  it("Uses the SAME disable path as the rest of the composer, not a second one", () => {
    renderComposer({ ligada: true, donoDaConversa: null });
    expect(screen.getByTestId("reply-review-panel")).toHaveAttribute("data-disabled", "true");
  });

  it("A conversation ALREADY claimed by another attendant also locks under the same rule", () => {
    renderComposer({ ligada: true, donoDaConversa: OTHER });
    expect(screen.getByLabelText("Message")).toBeDisabled();
  });
});

describe("Option ENABLED after TAKEOVER: the box unlocks and sending works", () => {
  it("With the current attendant as owner, text can be entered and the message sends", async () => {
    renderComposer({ ligada: true, donoDaConversa: ATTENDANT });

    const fieldLocal = screen.getByLabelText("Message") as HTMLTextAreaElement;
    expect(fieldLocal).not.toBeDisabled();
    expect(screen.queryByTestId("aviso-assumir")).toBeNull();
    expect(screen.getByTestId("reply-review-panel")).toHaveAttribute("data-disabled", "false");

    await userEvent.type(fieldLocal, "Oi, tudo bem?");
    await userEvent.click(screen.getByLabelText("Send"));

    expect(sendMutate).toHaveBeenCalledTimes(1);
    expect(sendMutate.mock.calls[0]![0]).toMatchObject({
      conversation_id: "conv-1",
      body: "Oi, tudo bem?",
      type: "text",
    });
  });

  it("An internal note also passes when the conversation is yours", async () => {
    renderComposer({ ligada: true, donoDaConversa: ATTENDANT });

    await userEvent.click(screen.getByText("Internal note"));
    await userEvent.type(screen.getByLabelText("Message"), "combinado com o time");
    await userEvent.click(screen.getByLabelText("Send"));

    expect(noteMutate).toHaveBeenCalledTimes(1);
    expect(sendMutate).not.toHaveBeenCalled();
  });
});

describe("CONTROL: option DISABLED — today's behavior in both states", () => {
  it("An unowned conversation still accepts and sends as before", async () => {
    renderComposer({ ligada: false, donoDaConversa: null });

    const fieldLocal2 = screen.getByLabelText("Message");
    expect(fieldLocal2).not.toBeDisabled();
    expect(screen.queryByTestId("aviso-assumir")).toBeNull();

    await userEvent.type(fieldLocal2, "resposta de quem não assumiu");
    await userEvent.click(screen.getByLabelText("Send"));

    expect(sendMutate).toHaveBeenCalledTimes(1);
  });

  it("A conversation owned by ANOTHER person still accepts input as today", async () => {
    renderComposer({ ligada: false, donoDaConversa: OTHER });

    const fieldLocal3 = screen.getByLabelText("Message");
    expect(fieldLocal3).not.toBeDisabled();

    await userEvent.type(fieldLocal3, "ajudando um colega");
    await userEvent.click(screen.getByLabelText("Send"));

    expect(sendMutate).toHaveBeenCalledTimes(1);
  });
});

describe("The queued conversation after the first send (#4148)", () => {
  it("The field regains focus: a second message sends without clicking it", async () => {
    const viewLocal = renderComposer({ ligada: false, donoDaConversa: null });

    const fieldLocal4 = screen.getByLabelText("Message") as HTMLTextAreaElement;
    await userEvent.type(fieldLocal4, "primeira mensagem");
    expect(fieldLocal4).toHaveFocus();

    await userEvent.click(screen.getByLabelText("Send"));
    expect(sendMutate).toHaveBeenCalledTimes(1);
    expect(fieldLocal4.value).toBe("");

    viewLocal.rerender(
      <Composer
        conversationId="conv-1"
        contactName="Rafael Melgaço"
        aguardandoAssumir={composerBloqueadoAteAssumir({
          ligada: false,
          donoDaConversa: ATTENDANT,
          atendenteId: ATTENDANT,
        })}
      />,
    );
    expect(screen.getByLabelText("Message")).toBe(fieldLocal4);
    await waitFor(() => expect(fieldLocal4).toHaveFocus());

    await userEvent.type(fieldLocal4, "segunda mensagem{Enter}");
    expect(sendMutate).toHaveBeenCalledTimes(2);
    expect(sendMutate.mock.calls[1]![0]).toMatchObject({
      body: "segunda mensagem",
      type: "text",
    });
  });
});
