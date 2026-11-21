import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

/** O que o `useT()` real devolve: uma função `texto -> string`. */
type Tradutor = (texto: string) => string;

const DICIONARIO: Record<string, { es: string }> = {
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

function fazTradutor(idioma: "pt_BR" | "es"): Tradutor {
  return (texto) => {
    if (idioma === "pt_BR") return texto;
    return DICIONARIO[texto]?.es ?? texto;
  };
}

// `vi.mock` é hoisted para o topo do arquivo: os spies têm de nascer no mesmo
// escopo, senão a factory enxerga a const antes da inicialização.
const { sendMutate, noteMutate, toastWarning } = vi.hoisted(() => ({
  sendMutate: vi.fn(),
  noteMutate: vi.fn(),
  toastWarning: vi.fn(),
}));

let idioma: "pt_BR" | "es" = "pt_BR";

vi.mock("@/hooks/i18n/useT", () => ({
  useT: () => fazTradutor(idioma),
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
  // Sem grupo (#3245): a barra e o slash-menu são os de antes dos grupos, que é
  // o caminho que estes casos medem.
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
  podarMencoesDaEdicao: vi.fn((_antes: string, _depois: string, m: unknown) => m),
  podarMencoes: vi.fn((_texto: string, m: unknown) => m),
  resolverMencao: vi.fn(() => null),
}));

vi.mock("@/lib/messaging/contact-card", () => ({
  resolveSharedContact: vi.fn(),
}));

// Os filhos do compositor são render de tela: o que este teste mede é o corpo que
// SAI do `handleSubmit`, então cada um vira um placeholder sem comportamento.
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

async function enviarDigitando(texto: string, via: "botao" | "enter" = "botao") {
  const campo = screen.getByRole("textbox");
  fireEvent.change(campo, { target: { value: texto } });
  if (via === "botao") {
    await userEvent.click(screen.getByRole("button", { name: /Send/i }));
  } else {
    fireEvent.keyDown(campo, { key: "Enter" });
  }
}

beforeEach(() => {
  idioma = "pt_BR";
  sendMutate.mockReset();
  noteMutate.mockReset();
  toastWarning.mockReset();
});

describe("curinga DIGITADO interpola no envio (#2891)", () => {
  it("pt_BR: {{primeiro_nome}} digitado sai resolvido no corpo do POST", async () => {
    renderComposer({ contactName: "Rafael Melgaço" });

    await enviarDigitando("Hi {{primeiro_nome}}, how are you?");

    expect(sendMutate).toHaveBeenCalledTimes(1);
    expect(sendMutate.mock.calls[0]![0]).toMatchObject({
      conversation_id: "conv-1",
      body: "Hi Rafael, how are you?",
      type: "text",
    });
  });

  it("es: o mesmo texto digitado sai resolvido no corpo do POST", async () => {
    idioma = "es";
    renderComposer({ contactName: "Rafael Melgaço" });

    await enviarDigitando("Hi {{primeiro_nome}}, how are you?");

    expect(sendMutate).toHaveBeenCalledTimes(1);
    expect(sendMutate.mock.calls[0]![0]).toMatchObject({ body: "Hi Rafael, how are you?" });
  });

  it("{{nome}} digitado sai como o nome completo", async () => {
    renderComposer({ contactName: "Rafael Melgaço" });

    await enviarDigitando("Falo com {{nome}}?");

    expect(sendMutate.mock.calls[0]![0]).toMatchObject({ body: "Falo com Rafael Melgaço?" });
  });

  it("espaços e case na chave digitada também interpolam", async () => {
    renderComposer({ contactName: "Ana Paula" });

    await enviarDigitando("Oi {{ Primeiro_Nome }}!");

    expect(sendMutate.mock.calls[0]![0]).toMatchObject({ body: "Oi Ana!" });
  });

  it("fallback do CRM para o canal (#2744): sem `name`, `display_name` resolve", async () => {
    renderComposer({ contactName: null, contactDisplayName: "Rafael Melgaço" });

    await enviarDigitando("Oi {{primeiro_nome}}!");

    expect(sendMutate.mock.calls[0]![0]).toMatchObject({ body: "Oi Rafael!" });
  });

  it("a tecla Enter interpola do MESMO jeito que o botão", async () => {
    renderComposer({ contactName: "Rafael Melgaço" });

    await enviarDigitando("Hi {{primeiro_nome}}, how are you?", "enter");

    expect(sendMutate.mock.calls[0]![0]).toMatchObject({ body: "Hi Rafael, how are you?" });
  });
});

describe("o que o conserto NÃO muda (preservado, medido)", () => {
  it("chave desconhecida digitada segue literal — não é problema de nome", async () => {
    renderComposer({ contactName: "Rafael Melgaço" });

    await enviarDigitando("Cupom {{codigo}}");

    expect(sendMutate.mock.calls[0]![0]).toMatchObject({ body: "Cupom {{codigo}}" });
  });

  it("contato SEM nome: a faixa do #2844 continua barrando o envio digitado", async () => {
    renderComposer({ contactName: null, contactDisplayName: null });

    await enviarDigitando("Hi {{primeiro_nome}}, how are you?");

    expect(sendMutate).not.toHaveBeenCalled();
    expect(screen.getByTestId("aviso-curinga-literal")).toBeInTheDocument();
  });

  it("sem curinga nenhum o texto sai digitado, sem faixa e sem toast", async () => {
    renderComposer({ contactName: "Rafael Melgaço" });

    await enviarDigitando("Oi, tudo bem?");

    expect(sendMutate.mock.calls[0]![0]).toMatchObject({ body: "Oi, tudo bem?" });
    expect(screen.queryByTestId("aviso-curinga-literal")).not.toBeInTheDocument();
    expect(toastWarning).not.toHaveBeenCalled();
  });

  it("o campo volta ao literal no restoreOnError — o que o atendente digitou é o que resta", async () => {
    sendMutate.mockImplementation((_payload: unknown, opts: { onError: () => void }) => opts.onError());
    renderComposer({ contactName: "Rafael Melgaço" });

    await enviarDigitando("Hi {{primeiro_nome}}, how are you?");

    expect(sendMutate).toHaveBeenCalledTimes(1);
    expect((screen.getByLabelText("Message") as HTMLTextAreaElement).value).toBe(
      "Hi {{primeiro_nome}}, how are you?",
    );
  });

  it("nota interna não interpola — ela não vai ao cliente", async () => {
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

  it("texto digitado numa conversa e enviado noutra leva o nome do contato de DESTINO", async () => {
    const { rerender } = renderComposer({ contactName: "Rafael Melgaço" });
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Oi {{primeiro_nome}}" } });

    rerender(<Composer conversationId="conv-2" initialDraft="" contactName="Ana Paula" contactDisplayName={null} />);
    await userEvent.click(screen.getByRole("button", { name: /Send/i }));

    expect(sendMutate).toHaveBeenCalledTimes(1);
    expect(sendMutate.mock.calls[0]![0]).toMatchObject({ conversation_id: "conv-2", body: "Oi Ana" });
  });
});

describe("Enter no toque quebra linha; quem envia é o botão (F2)", () => {
  afterEach(() => vi.unstubAllGlobals());

  function ponteiro(grosso: boolean) {
    vi.stubGlobal(
      "matchMedia",
      (q: string) => ({ matches: grosso && q.includes("coarse"), media: q }) as MediaQueryList,
    );
  }

  it("ponteiro grosso: Enter NÃO envia e não é cancelado (o navegador quebra a linha)", () => {
    ponteiro(true);
    renderComposer({ contactName: "Rafael Melgaço" });
    const campo = screen.getByRole("textbox");
    fireEvent.change(campo, { target: { value: "linha 1" } });
    const naoCancelado = fireEvent.keyDown(campo, { key: "Enter" });
    expect(naoCancelado).toBe(true);
    expect(sendMutate).not.toHaveBeenCalled();
  });

  it("ponteiro grosso + Ctrl+Enter ou Cmd+Enter envia", () => {
    ponteiro(true);
    renderComposer({ contactName: "Rafael Melgaço" });
    const campo = screen.getByRole("textbox");
    fireEvent.change(campo, { target: { value: "oi" } });
    fireEvent.keyDown(campo, { key: "Enter", ctrlKey: true });
    fireEvent.change(campo, { target: { value: "de novo" } });
    fireEvent.keyDown(campo, { key: "Enter", metaKey: true });
    expect(sendMutate).toHaveBeenCalledTimes(2);
  });

  it("ponteiro fino: Enter continua enviando, como sempre", () => {
    ponteiro(false);
    renderComposer({ contactName: "Rafael Melgaço" });
    const campo = screen.getByRole("textbox");
    fireEvent.change(campo, { target: { value: "oi" } });
    const naoCancelado = fireEvent.keyDown(campo, { key: "Enter" });
    expect(naoCancelado).toBe(false);
    expect(sendMutate).toHaveBeenCalledTimes(1);
  });
});

describe("campo e alvos pensados para o toque (F2)", () => {
  it("o campo usa 16px abaixo do md (o iPhone não amplia a página) e 44px de altura", () => {
    renderComposer({ contactName: "Rafael Melgaço" });
    const campo = screen.getByRole("textbox");
    expect(campo.className).toMatch(/(^|\s)text-base(\s|$)/);
    expect(campo.className).toContain("md:text-sm");
    expect(campo.className).toMatch(/(^|\s)min-h-11(\s|$)/);
  });

  it("o botão Enviar não fixa h-9: herda os 44px do size=icon abaixo do lg", () => {
    renderComposer({ contactName: "Rafael Melgaço" });
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "oi" } });
    const enviar = screen.getByRole("button", { name: /Send/i });
    expect(enviar.className).not.toMatch(/(^|\s)h-9(\s|$)/);
    expect(enviar.className).toContain("h-11");
  });
});
