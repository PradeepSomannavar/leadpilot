import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  enviar: vi.fn(),
  subirAnexo: vi.fn(),
  criarTemplate: vi.fn(),
  subirTemplate: vi.fn(),
  apagarTemplate: vi.fn(),
  toastErro: vi.fn(),
  toastOk: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { error: h.toastErro, success: h.toastOk, warning: vi.fn() },
}));
vi.mock("@/hooks/inbox/useSendMessage", () => ({
  useSendMessage: () => ({


    mutate: (payload: unknown, options?: { onSuccess?: () => void }) => {
      h.enviar(payload);
      options?.onSuccess?.();
    },
    isPending: false,
  }),
}));
vi.mock("@/hooks/inbox/useCreateNote", () => ({
  useCreateNote: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useUploadMedia", () => ({
  useUploadMedia: () => ({ mutateAsync: h.subirAnexo, isPending: false }),
}));
vi.mock("@/hooks/templates/useUploadTemplateMedia", () => ({
  useUploadTemplateMedia: () => ({ mutateAsync: h.subirTemplate, isPending: false }),
}));
vi.mock("@/hooks/inbox/useMessageTemplates", () => ({

  useGruposDeRespostas: () => ({ data: [] }),
  useMessageTemplates: () => ({ data: RESOURCES, isLoading: false }),
}));
vi.mock("@/hooks/inbox/useDraftReply", () => ({
  useDraftReply: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    post: (url: string, body: unknown) => h.criarTemplate(url, body),
    patch: async () => ({ data: {} }),
    delete: async (url: string) => h.apagarTemplate(url),
    get: async () => ({ data: [], meta: { has_more: false } }),
  },
}));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  usePermission: () => true,
  usePaisDaOrgAtiva: () => null,
}));

import { Composer } from "@/components/inbox/Composer";
import { BarraDeRecursos } from "@/components/inbox/composer/BarraDeRecursos";
import { TemplateFormDialog } from "@/app/app/templates/_components/TemplateFormDialog";
import type { Recurso } from "@/lib/inbox/recursos";
import { MOTIVO_RESPOSTA_RAPIDA_SEM_CONTEUDO } from "@/lib/inbox/resposta-rapida";

const ORG = "11111111-1111-4111-8111-111111111111";
const TPL = "22222222-2222-4222-8222-222222222222";
const CONV = "aaaaaaaa-3333-4000-8000-000000000001";

const TEXT_ID = "aaaaaaaa-1111-4111-8111-111111111111";
const AUDIO_ID = "bbbbbbbb-2222-4222-8222-222222222222";
const COMBINED_ID = "cccccccc-3333-4333-8333-333333333333";
const EMPTY_ID = "dddddddd-4444-4444-8444-444444444444";

const FILE_IMAGE = "0a0b0c0d-0000-4000-8000-000000000002.jpg";
const FILE_AUDIO = "0a0b0c0d-0000-4000-8000-000000000003.ogg";
const AUDIO_PATH = `${ORG}/templates/${AUDIO_ID}/${FILE_AUDIO}`;
const IMAGE_PATH = `${ORG}/templates/${COMBINED_ID}/${FILE_IMAGE}`;
const AUDIO_COMBINED_PATH = `${ORG}/templates/${COMBINED_ID}/${FILE_AUDIO}`;

const RESOURCES = [
  {
    id: TEXT_ID,
    title: "Boas vindas",
    body: "Hi {{primeiro_nome}}, how are you?",
    shortcut: null,
    owner_user_id: null,
    midias: [],
  },
  {
    id: AUDIO_ID,
    title: "Áudio preço",
    body: "",
    shortcut: null,
    owner_user_id: null,
    midias: [{ storage_path: AUDIO_PATH, media_mime: "audio/ogg", media_size_bytes: 1234 }],
  },
  {
    id: COMBINED_ID,
    title: "Tabela e áudio",
    body: "Olha os dois, {{primeiro_nome}}",
    shortcut: null,
    owner_user_id: null,
    midias: [
      { storage_path: IMAGE_PATH, media_mime: "image/jpeg", media_size_bytes: 4321 },
      { storage_path: AUDIO_COMBINED_PATH, media_mime: "audio/ogg", media_size_bytes: 999 },
    ],
  },
  {
    id: EMPTY_ID,
    title: "Resposta vazia",
    body: "   ",
    shortcut: null,
    owner_user_id: null,
    midias: [],
  },
];

function renderComposer() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <Composer conversationId={CONV} contactName="Ana" />
    </QueryClientProvider>,
  );
}

function renderForm() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <TemplateFormDialog open onOpenChange={() => {}} canShare={false} template={null} />
    </QueryClientProvider>,
  );
}

const fileLocal = (name: string, type: string) =>
  new File([new Uint8Array([1, 2, 3])], name, { type });

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  h.criarTemplate.mockResolvedValue({ data: { id: TPL } });
  h.subirTemplate.mockResolvedValue([]);
  h.subirAnexo.mockImplementation(
    async ({ file }: { file: File }) => ({
      storage_path: `${ORG}/upload/${file.name}`,
      media_mime: file.type,
      media_size_bytes: 3,
      kind: file.type.startsWith("audio/") ? "audio" : "image",
    }),
  );
  h.fetch.mockResolvedValue({
    ok: true,
    blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: "application/octet-stream" }),
  });
  vi.stubGlobal("fetch", h.fetch);
});

describe("registration (#3009): the new case is accepted, the empty one is rejected with reason", () => {
  const nameLocal = (titulo: string) =>
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: titulo } });
  const submeter = () => fireEvent.submit(screen.getByLabelText("Title").closest("form")!);

  it("text + image + audio: accepted, and POST takes the body and both files go up", async () => {
    renderForm();
    nameLocal("Tabela e áudio");
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "Olha a tabela e o áudio" },
    });
    fireEvent.change(document.getElementById("tpl-midias")!, {
      target: { files: [fileLocal("tabela.png", "image/png")] },
    });
    fireEvent.change(document.getElementById("tpl-audio")!, {
      target: { files: [fileLocal("explicacao.ogg", "audio/ogg")] },
    });
    submeter();

    await waitFor(() => expect(h.criarTemplate).toHaveBeenCalledTimes(1));


    expect(h.criarTemplate.mock.calls[0]![1]).toMatchObject({
      title: "Tabela e áudio",
      body: "Olha a tabela e o áudio",
    });
    await waitFor(() => expect(h.subirTemplate).toHaveBeenCalledTimes(2));
    const subidos = h.subirTemplate.mock.calls.map(
      (call) => (call[0] as { file: File }).file.name,
    );
    expect(subidos).toEqual(["tabela.png", "explicacao.ogg"]);
    expect(h.toastErro).not.toHaveBeenCalled();
  });

  it("image only: accepted without text — the Message field is no longer mandatory", async () => {
    renderForm();
    nameLocal("Só a foto");
    fireEvent.change(document.getElementById("tpl-midias")!, {
      target: { files: [fileLocal("foto.png", "image/png")] },
    });
    submeter();

    await waitFor(() => expect(h.criarTemplate).toHaveBeenCalledTimes(1));
    expect(h.criarTemplate.mock.calls[0]![1]).toMatchObject({ title: "Só a foto", body: "" });
    await waitFor(() => expect(h.subirTemplate).toHaveBeenCalledTimes(1));
    expect(h.subirTemplate.mock.calls[0]![0]).toMatchObject({
      file: expect.objectContaining({ name: "foto.png" }),
    });
  });

  it("without any content: DOES NOT save, and the reason is the ruler", async () => {
    renderForm();
    nameLocal("Nada dentro");
    submeter();

    await waitFor(() => expect(h.toastErro).toHaveBeenCalledWith(MOTIVO_RESPOSTA_RAPIDA_SEM_CONTEUDO));
    expect(h.criarTemplate).not.toHaveBeenCalled();
    expect(h.subirTemplate).not.toHaveBeenCalled();
  });
});

describe("Inbox bar (#3009): the type comes from the ruler", () => {
  it("preserves draft lock and also identifies an invalid response", () => {
    const choose = vi.fn();
    const hint = "Há um rascunho no campo. Envie ou limpe antes de escolher uma resposta rápida.";
    render(
      <BarraDeRecursos
        recursos={RESOURCES as unknown as Recurso[]}
        onEscolher={choose}
        disabled
        dica={hint}
        storage={null}
      />,
    );

    const validates = screen.getByRole("button", { name: /tabela e áudio/i });
    expect(validates).toBeDisabled();
    expect(validates).toHaveAttribute("data-recurso-tipo", "texto+imagem+audio");
    expect(validates).toHaveAttribute("title", hint);
    const invalidates = screen.getByRole("button", { name: /resposta vazia/i });
    expect(invalidates).toBeDisabled();
    expect(invalidates.getAttribute("title")).toContain(hint);
    expect(invalidates.getAttribute("title")).toContain(MOTIVO_RESPOSTA_RAPIDA_SEM_CONTEUDO);
    fireEvent.click(validates);
    fireEvent.click(invalidates);
    expect(choose).not.toHaveBeenCalled();
  });

  it("the four cases: two from before byte by byte, the new one and the invalid one", () => {
    render(
      <BarraDeRecursos
        recursos={RESOURCES as unknown as Recurso[]}
        onEscolher={vi.fn()}
        storage={null}
      />,
    );

    const bar = screen.getByTestId("barra-de-recursos");
    const button = (name: RegExp) => within(bar).getByRole("button", { name: name });


    const onlyText = button(/^Boas vindas$/);
    expect(onlyText).toHaveAttribute("data-recurso-tipo", "texto");

    const onlyAudio = button(/áudio preço/i);
    expect(onlyAudio).toHaveAttribute("data-recurso-tipo", "audio");
    expect(onlyAudio.textContent).toBe("🎧 Áudio preço");


    const three = button(/tabela e áudio/i);
    expect(three).toHaveAttribute("data-recurso-tipo", "texto+imagem+audio");
    expect(three.textContent).toBe("🖼🎧 Tabela e áudio");



    const empty = button(/resposta vazia/i);
    expect(empty).toHaveAttribute("data-recurso-tipo", "invalida");
    expect(empty).toHaveAttribute("title", MOTIVO_RESPOSTA_RAPIDA_SEM_CONTEUDO);
  });
});

describe("sending (#3009): combined goes to the queue and leaves the usual route", () => {
  it("text+image+audio: queue with both attachments, text as caption, nothing sent on click", async () => {
    renderComposer();

    fireEvent.click(screen.getByRole("button", { name: /tabela e áudio/i }));

    const queue = await screen.findByRole("dialog");
    expect(within(queue).getByRole("img")).toBeInTheDocument();
    expect(within(queue).getAllByRole("button", { name: "Remove image" })).toHaveLength(2);
    expect(h.fetch).toHaveBeenCalledWith(`/api/v1/message-templates/${COMBINED_ID}/midias/0`);
    expect(h.fetch).toHaveBeenCalledWith(`/api/v1/message-templates/${COMBINED_ID}/midias/1`);

    expect(within(queue).getByLabelText("Caption")).toHaveValue("Olha os dois, Ana");
    expect(screen.getByLabelText(/Message/i)).toHaveValue("");

    expect(h.enviar).not.toHaveBeenCalled();



    fireEvent.click(within(queue).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(h.enviar).toHaveBeenCalledTimes(2));
    expect(h.enviar.mock.calls.map((call) => call[0])).toEqual([
      expect.objectContaining({
        type: "image",
        body: "Olha os dois, Ana",
        conversation_id: CONV,
      }),
      expect.objectContaining({ type: "audio", body: undefined, conversation_id: CONV }),
    ]);
  });

  it("response without content: refused with reason, without touching the field", () => {
    renderComposer();

    fireEvent.click(screen.getByRole("button", { name: /resposta vazia/i }));

    expect(h.toastErro).toHaveBeenCalledWith(MOTIVO_RESPOSTA_RAPIDA_SEM_CONTEUDO);
    expect(screen.getByLabelText(/Message/i)).toHaveValue("");
    expect(h.fetch).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(h.enviar).not.toHaveBeenCalled();
  });

  it("REGRESSION: only text continues to go to the field, and only audio to the queue", async () => {
    renderComposer();

    fireEvent.click(screen.getByRole("button", { name: /^Boas vindas$/ }));
    const field = screen.getByLabelText(/Message/i);
    expect(field).toHaveValue("Oi Ana, tudo bem?");
    expect(screen.queryByRole("dialog")).toBeNull();



    const buttonOfAudio = screen.getByRole("button", { name: /áudio preço/i });
    expect(buttonOfAudio).toBeDisabled();
    fireEvent.click(buttonOfAudio);
    expect(field).toHaveValue("Oi Ana, tudo bem?");
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.change(field, { target: { value: "" } });
    expect(buttonOfAudio).toBeEnabled();
    fireEvent.click(buttonOfAudio);
    const queue = await screen.findByRole("dialog");
    expect(within(queue).getByText(FILE_AUDIO)).toBeInTheDocument();
    expect(h.enviar).not.toHaveBeenCalled();
  });
});
