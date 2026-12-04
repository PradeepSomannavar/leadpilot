import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

type Translator = (textLocal: string) => string;

const DICTIONARY: Record<string, { es: string }> = {
  Responder: { es: "Reply" },
  "Nota interna": { es: "Internal note" },
  Enviar: { es: "Send" },
  Mensagem: { es: "Mensaje" },
  "Escreva uma mensagem…": { es: "Escribe un mensaje…" },
  "Escreva uma nota interna… (só o time vê)": { es: "Escribe una nota interna… (solo el equipo la ve)" },
  "Enter envia · Shift+Enter quebra linha": { es: "Enter envía · Shift+Enter salta de línea" },
  "Enter salva a nota · Shift+Enter quebra línea": {
    es: "Enter guarda la nota · Shift+Enter salta de línea",
  },
  "Enter salva a nota · Shift+Enter quebra linha": {
    es: "Enter guarda la nota · Shift+Enter salta de línea",
  },
  "Contato sem nome no CRM: {{nome}}/{{primeiro_nome}} ficaram literais no texto. Edite antes de enviar.": {
    es: "Contacto sin nombre en el CRM: {{nome}}/{{primeiro_nome}} quedaron como texto literal en el mensaje. Edítalo antes de enviar.",
  },
  "Atendente": { es: "Agent" },
};

function doesTranslator(language: "pt_BR" | "es"): Translator {
  return (textLocal2) => {
    if (language === "pt_BR") return textLocal2;
    return DICTIONARY[textLocal2]?.es ?? textLocal2;
  };
}

const { sendMutate, noteMutate, toastWarning } = vi.hoisted(() => ({
  sendMutate: vi.fn(),
  noteMutate: vi.fn(),
  toastWarning: vi.fn(),
}));

let languageLocal: "pt_BR" | "es" = "pt_BR";

vi.mock("@/hooks/i18n/useT", () => ({
  useT: () => doesTranslator(languageLocal),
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
  useRascunhoAssistido: () => ({ sugestao: undefined, invalidar: () => {} }),
}));

vi.mock("@/hooks/inbox/useAssignableMembers", () => ({
  useAssignableMembers: () => ({ data: [] }),
}));

vi.mock("@/hooks/inbox/useMessageTemplates", () => ({
  useMessageTemplates: () => ({ data: [], isLoading: false }),
  useGruposDeRespostas: () => ({ data: [] }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: toastWarning },
}));

vi.mock("@/lib/inbox/clipboard-image", () => ({
  imagemDoClipboard: vi.fn(() => null),
}));

vi.mock("@/lib/notifications/mentions", () => ({
  embutirMencoes: vi.fn((body: string) => body),
  podarMencoesDaEdicao: vi.fn((_before: string, _after: string, m: unknown) => m),
  podarMencoes: vi.fn((_text: string, m: unknown) => m),
  resolverMencao: vi.fn(() => null),
}));

vi.mock("@/lib/messaging/contact-card", () => ({
  resolveSharedContact: vi.fn(),
}));

vi.mock("@/components/inbox/composer/ReplyReviewPanel", () => ({
  ReplyReviewPanel: () => null,
}));
vi.mock("@/components/inbox/composer/DraftReplyButton", () => ({
  DraftReplyButton: () => null,
}));
vi.mock("@/components/inbox/composer/TemplateMenu", () => ({
  resolveSlash: (text: string) => {
    if (!text.startsWith("/")) return { open: false, query: "" };
    const rest = text.slice(1);
    if (/\s/.test(rest)) return { open: false, query: "" };
    return { open: true, query: rest };
  },
  TemplateMenu: () => null,
}));
vi.mock("@/components/inbox/composer/MentionMenu", () => ({
  resolverMencao: () => null,
  opcoesDeMencao: () => [],
  MentionMenu: () => null,
}));
vi.mock("@/components/inbox/composer/AttachMenu", () => ({
  AttachMenu: () => null,
}));
vi.mock("@/components/inbox/composer/AttachmentPreviewDialog", () => ({
  AttachmentPreviewDialog: () => null,
}));
vi.mock("@/components/inbox/composer/ContactPickerDialog", () => ({
  ContactPickerDialog: () => null,
}));
vi.mock("@/components/inbox/composer/AudioRecorder", () => ({
  AudioRecorder: () => null,
}));
vi.mock("@/components/inbox/composer/EmojiButton", () => ({
  EmojiButton: () => null,
}));

import { Composer } from "./Composer";

function renderComposer(opts?: {
  contactName?: string | null;
  contactDisplayName?: string | null;
  initialDraft?: string;
}) {
  return render(
    <Composer
      conversationId="conv-1"
      initialDraft={opts?.initialDraft ?? ""}
      contactName={opts?.contactName === undefined ? "Rafael Melgaço" : opts.contactName}
      contactDisplayName={opts?.contactDisplayName ?? null}
    />,
  );
}

async function sendTyping(textLocal3: string, via: "botao" | "enter" = "botao") {
  const field = screen.getByRole("textbox");
  fireEvent.change(field, { target: { value: textLocal3 } });
  if (via === "botao") {
    await userEvent.click(screen.getByRole("button", { name: /Send/i }));
  } else {
    fireEvent.keyDown(field, { key: "Enter" });
  }
}

beforeEach(() => {
  languageLocal = "pt_BR";
  sendMutate.mockReset();
  noteMutate.mockReset();
  toastWarning.mockReset();
});

describe("TYPED wildcard interpolates on send (#2891)", () => {
  it("pt_BR: typed {{primeiro_nome}} is resolved in the POST body", async () => {
    renderComposer({ contactName: "Rafael Melgaço" });

    await sendTyping("Hi {{primeiro_nome}}, how are you?");

    expect(sendMutate).toHaveBeenCalledTimes(1);
    expect(sendMutate.mock.calls[0]![0]).toMatchObject({
      conversation_id: "conv-1",
      body: "Hi Rafael, how are you?",
      type: "text",
    });
  });

  it("es: the same typed text is resolved in the POST body", async () => {
    languageLocal = "es";
    renderComposer({ contactName: "Rafael Melgaço" });

    await sendTyping("Hi {{primeiro_nome}}, how are you?");

    expect(sendMutate).toHaveBeenCalledTimes(1);
    expect(sendMutate.mock.calls[0]![0]).toMatchObject({ body: "Hi Rafael, how are you?" });
  });

  it("Typed {{nome}} resolves to the full name", async () => {
    renderComposer({ contactName: "Rafael Melgaço" });

    await sendTyping("Falo com {{nome}}?");

    expect(sendMutate.mock.calls[0]![0]).toMatchObject({ body: "Falo com Rafael Melgaço?" });
  });

  it("Spaces and case in a typed key also interpolate", async () => {
    renderComposer({ contactName: "Ana Paula" });

    await sendTyping("Oi {{ Primeiro_Nome }}!");

    expect(sendMutate.mock.calls[0]![0]).toMatchObject({ body: "Oi Ana!" });
  });

  it("CRM fallback for the channel (#2744): without `name`, `display_name` resolves", async () => {
    renderComposer({ contactName: null, contactDisplayName: "Rafael Melgaço" });

    await sendTyping("Oi {{primeiro_nome}}!");

    expect(sendMutate.mock.calls[0]![0]).toMatchObject({ body: "Oi Rafael!" });
  });

  it("Enter interpolates in the SAME way as the button", async () => {
    renderComposer({ contactName: "Rafael Melgaço" });

    await sendTyping("Hi {{primeiro_nome}}, how are you?", "enter");

    expect(sendMutate.mock.calls[0]![0]).toMatchObject({ body: "Hi Rafael, how are you?" });
  });
});

describe("What the fix does NOT change — preserved and measured", () => {
  it("An unknown typed key stays literal — not a name problem", async () => {
    renderComposer({ contactName: "Rafael Melgaço" });

    await sendTyping("Cupom {{codigo}}");

    expect(sendMutate.mock.calls[0]![0]).toMatchObject({ body: "Cupom {{codigo}}" });
  });

  it("A contact WITHOUT a name: the #2844 banner still blocks typed sending", async () => {
    renderComposer({ contactName: null, contactDisplayName: null });

    await sendTyping("Hi {{primeiro_nome}}, how are you?");

    expect(sendMutate).not.toHaveBeenCalled();
    expect(screen.getByTestId("aviso-curinga-literal")).toBeInTheDocument();
  });

  it("Without wildcards, typed text sends unchanged without a banner or toast", async () => {
    renderComposer({ contactName: "Rafael Melgaço" });

    await sendTyping("Oi, tudo bem?");

    expect(sendMutate.mock.calls[0]![0]).toMatchObject({ body: "Oi, tudo bem?" });
    expect(screen.queryByTestId("aviso-curinga-literal")).not.toBeInTheDocument();
    expect(toastWarning).not.toHaveBeenCalled();
  });

  it("The field returns to the literal on restoreOnError — what the attendant typed remains", async () => {
    sendMutate.mockImplementation((_payload: unknown, opts: { onError: () => void }) => opts.onError());
    renderComposer({ contactName: "Rafael Melgaço" });

    await sendTyping("Hi {{primeiro_nome}}, how are you?");

    expect(sendMutate).toHaveBeenCalledTimes(1);
    expect((screen.getByLabelText("Message") as HTMLTextAreaElement).value).toBe(
      "Hi {{primeiro_nome}}, how are you?",
    );
  });

  it("An internal note does not interpolate — it does not go to the customer", async () => {
    renderComposer({ contactName: "Rafael Melgaço" });

    await userEvent.click(screen.getByText("Internal note"));
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "Viu {{primeiro_nome}} na planilha" },
    });
    await userEvent.click(screen.getByLabelText("Send"));

    expect(noteMutate).toHaveBeenCalledTimes(1);
    expect(noteMutate.mock.calls[0]![0]).toMatchObject({
      conversation_id: "conv-1",
      body: "Viu {{primeiro_nome}} na planilha",
    });
    expect(sendMutate).not.toHaveBeenCalled();
  });

  it("Text typed in one conversation and sent in another uses the DESTINATION contact name", async () => {
    const { rerender } = renderComposer({ contactName: "Rafael Melgaço" });
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Oi {{primeiro_nome}}" } });

    rerender(<Composer conversationId="conv-2" initialDraft="" contactName="Ana Paula" contactDisplayName={null} />);
    await userEvent.click(screen.getByRole("button", { name: /Send/i }));

    expect(sendMutate).toHaveBeenCalledTimes(1);
    expect(sendMutate.mock.calls[0]![0]).toMatchObject({ conversation_id: "conv-2", body: "Oi Ana" });
  });
});

describe("Enter on touch inserts a newline; the button sends (F2)", () => {
  afterEach(() => vi.unstubAllGlobals());

  function pointer(coarse: boolean) {
    vi.stubGlobal(
      "matchMedia",
      (q: string) => ({ matches: coarse && q.includes("coarse"), media: q }) as MediaQueryList,
    );
  }

  it("Coarse pointer: Enter does NOT send and is not canceled — the browser inserts a newline", () => {
    pointer(true);
    renderComposer({ contactName: "Rafael Melgaço" });
    const fieldLocal = screen.getByRole("textbox");
    fireEvent.change(fieldLocal, { target: { value: "linha 1" } });
    const notCanceled = fireEvent.keyDown(fieldLocal, { key: "Enter" });
    expect(notCanceled).toBe(true);
    expect(sendMutate).not.toHaveBeenCalled();
  });

  it("Coarse pointer + Ctrl+Enter or Cmd+Enter sends", () => {
    pointer(true);
    renderComposer({ contactName: "Rafael Melgaço" });
    const fieldLocal2 = screen.getByRole("textbox");
    fireEvent.change(fieldLocal2, { target: { value: "oi" } });
    fireEvent.keyDown(fieldLocal2, { key: "Enter", ctrlKey: true });
    fireEvent.change(fieldLocal2, { target: { value: "de novo" } });
    fireEvent.keyDown(fieldLocal2, { key: "Enter", metaKey: true });
    expect(sendMutate).toHaveBeenCalledTimes(2);
  });

  it("Fine pointer: Enter still sends as before", () => {
    pointer(false);
    renderComposer({ contactName: "Rafael Melgaço" });
    const fieldLocal3 = screen.getByRole("textbox");
    fireEvent.change(fieldLocal3, { target: { value: "oi" } });
    const notCanceledLocal = fireEvent.keyDown(fieldLocal3, { key: "Enter" });
    expect(notCanceledLocal).toBe(false);
    expect(sendMutate).toHaveBeenCalledTimes(1);
  });
});

describe("Field and targets designed for touch (F2)", () => {
  it("The field uses 16px below md to prevent iPhone zoom and has 44px height", () => {
    renderComposer({ contactName: "Rafael Melgaço" });
    const fieldLocal4 = screen.getByRole("textbox");
    expect(fieldLocal4.className).toMatch(/(^|\s)text-base(\s|$)/);
    expect(fieldLocal4.className).toContain("md:text-sm");
    expect(fieldLocal4.className).toMatch(/(^|\s)min-h-11(\s|$)/);
  });

  it("The send button does not fix h-9: it inherits 44px from size=icon below lg", () => {
    renderComposer({ contactName: "Rafael Melgaço" });
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "oi" } });
    const send = screen.getByRole("button", { name: /Send/i });
    expect(send.className).not.toMatch(/(^|\s)h-9(\s|$)/);
    expect(send.className).toContain("h-11");
  });
});
