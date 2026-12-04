import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const sendMock = vi.fn();
const postMock = vi.fn();
const getMock = vi.fn();
const fetchMock = vi.fn();

const ORG = "11111111-1111-4111-8111-111111111111";
const TEXT_ID = "aaaaaaaa-1111-4111-8111-111111111111";
const AUDIO_ID = "bbbbbbbb-2222-4222-8222-222222222222";
const IMAGE_ID = "cccccccc-3333-4333-8333-333333333333";
const SHORTCUT_ID = "dddddddd-4444-4444-8444-444444444444";

const AUDIO_PATH = `${ORG}/templates/${AUDIO_ID}/0a0b0c0d-0000-4000-8000-000000000001.ogg`;
const IMAGE_PATH = `${ORG}/templates/${IMAGE_ID}/0a0b0c0d-0000-4000-8000-000000000002.jpg`;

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


    id: IMAGE_ID,
    title: "Tabela de preços",
    body: "Olha a tabela, {{primeiro_nome}}",
    shortcut: null,
    owner_user_id: null,
    midias: [{ storage_path: IMAGE_PATH, media_mime: "image/jpeg", media_size_bytes: 48213 }],
  },
  {


    id: SHORTCUT_ID,
    title: "Só por atalho",
    body: "Modelo que ninguém escolhe à mão",
    shortcut: null,
    owner_user_id: null,
    midias: [],
    mostrar_na_barra: false,
  },
];

vi.mock("@/hooks/inbox/useSendMessage", () => ({
  useSendMessage: () => ({ mutate: sendMock, isPending: false }),
}));
vi.mock("@/hooks/inbox/useCreateNote", () => ({
  useCreateNote: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useUploadMedia", () => ({
  useUploadMedia: () => ({ mutateAsync: vi.fn(), isPending: false }),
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
    post: (...args: unknown[]) => postMock(...args) as Promise<unknown>,
    get: (...args: unknown[]) => getMock(...args) as Promise<unknown>,
  },
}));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  usePermission: () => true,

  usePaisDaOrgAtiva: () => null,
}));

import { Composer } from "@/components/inbox/Composer";
import { BarraDeRecursos } from "@/components/inbox/composer/BarraDeRecursos";
import { recursosDaBarra, type Recurso } from "@/lib/inbox/recursos";
import { lerRespostaRapidaGravada } from "@/lib/inbox/resposta-rapida";
import {
  RECURSOS_VISIVEIS_RECOLHIDA,
  chaveDaBarra,
  gravarBarraAberta,
  lerBarraAberta,
  recursosVisiveis,
} from "@/lib/inbox/barra-de-respostas";

const CONV = "aaaaaaaa-3333-4000-8000-000000000001";
const text = RESOURCES[0] as unknown as Recurso;
const audio = RESOURCES[1] as unknown as Recurso;
const image = RESOURCES[2] as unknown as Recurso;

function renderComposer(props: Record<string, unknown> = {}) {
  const qc = new QueryClient();
  return render(
    <QueryClientProvider client={qc}>
      <Composer conversationId={CONV} contactName="Ana" {...props} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();


  window.localStorage.clear();
  getMock.mockResolvedValue({ data: [], meta: { has_more: false } });


  fetchMock.mockResolvedValue({
    ok: true,
    blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: "application/octet-stream" }),
  });
  vi.stubGlobal("fetch", fetchMock);
});

describe("the type ruler (ex-`ehRecursoDeAudio`, #3009)", () => {
  it("who decides is the PATH, not the `media_mime` of the line", () => {
    expect(
      lerRespostaRapidaGravada({
        body: "",
        midias: [{ storage_path: AUDIO_PATH, media_mime: "image/jpeg", media_size_bytes: 1 }],
      }),
    ).toMatchObject({ ok: true, tipo: "audio", audios: 1, imagens: 0 });
    expect(
      lerRespostaRapidaGravada({
        body: "Olha a tabela",
        midias: [{ storage_path: IMAGE_PATH, media_mime: "audio/ogg", media_size_bytes: 1 }],
      }),
    ).toMatchObject({ ok: true, tipo: "texto+imagem", audios: 0, imagens: 1 });
  });
});

describe("BarraDeRecursos", () => {
  it("one button per title and click chooses the resource", () => {
    const onChoose = vi.fn();
    render(<BarraDeRecursos recursos={[text, audio, image]} onEscolher={onChoose} />);
    fireEvent.click(screen.getByRole("button", { name: /boas vindas/i }));
    expect(onChoose).toHaveBeenCalledWith(expect.objectContaining({ id: TEXT_ID }));
  });
});

describe("Composer + pre-made resources", () => {
  it("(a) TEXT ONLY feature puts the text IN THE FIELD, editable, and DOES NOT send it alone", () => {
    renderComposer();

    fireEvent.click(screen.getByRole("button", { name: /boas vindas/i }));

    const field = screen.getByLabelText(/Message/i);
    expect(field).toHaveValue("Hi Ana, how are you?");

    expect(field).not.toBeDisabled();

    expect(sendMock).not.toHaveBeenCalled();

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("(b) AUDIO resource puts the media in the ATTACHMENT QUEUE, without sending on click", async () => {
    renderComposer();

    fireEvent.click(screen.getByRole("button", { name: /áudio preço/i }));



    const queue = await screen.findByRole("dialog");
    expect(within(queue).getByText(AUDIO_PATH.split("/").pop() as string)).toBeInTheDocument();
    expect(screen.queryByTestId("anexo-de-recurso-pendente")).toBeNull();

    expect(fetchMock).toHaveBeenCalledWith(`/api/v1/message-templates/${AUDIO_ID}/midias/0`);

    expect(sendMock).not.toHaveBeenCalled();
  });

  it("(d) ⭐ feature WITH IMAGE: the image arrives in the QUEUE with a preview and the text becomes a CAPTION", async () => {
    renderComposer();

    fireEvent.click(screen.getByRole("button", { name: /tabela de preços/i }));

    const queue = await screen.findByRole("dialog");

    expect(within(queue).getByRole("img")).toBeInTheDocument();


    expect(within(queue).getByLabelText("Caption")).toHaveValue("Olha a tabela, Ana");
    expect(screen.getByLabelText(/Message/i)).toHaveValue("");
    expect(fetchMock).toHaveBeenCalledWith(`/api/v1/message-templates/${IMAGE_ID}/midias/0`);

    expect(sendMock).not.toHaveBeenCalled();
  });

  it.each([
    ["pela barra", () => fireEvent.click(screen.getByRole("button", { name: /áudio preço/i }))],
    [
      "pelo /",
      () => {
        fireEvent.change(screen.getByLabelText(/Message/i), { target: { value: "/áudio" } });
        fireEvent.click(within(screen.getByRole("listbox")).getByText("Áudio preço"));
      },
    ],
  ])("(f) after a chosen audio resource %s, the next `/` opens the menu", async (_, choose) => {
    renderComposer();

    choose();
    const queue = await screen.findByRole("dialog");
    fireEvent.click(within(queue).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.change(screen.getByLabelText(/Message/i), { target: { value: "/boas" } });
    expect(within(screen.getByRole("listbox")).getByText("Boas vindas")).toBeInTheDocument();
  });
});


const MANY = Array.from({ length: 8 }, (_, i) => ({
  id: `rrrrrrrr-0000-4000-8000-00000000000${i}`,
  title: `Resposta ${i + 1}`,
  body: "",
  shortcut: null,
  owner_user_id: null,
  midias: [],
})) as unknown as Recurso[];

describe("resourcesOfBar — ticking off leaves the bar, not the response", () => {
  const withKey = (show_in_bar: boolean | null | undefined, id: string): Recurso =>
    ({ id, title: id, body: "", midias: [], mostrar_na_barra: show_in_bar }) as unknown as Recurso;

  it("unchecked (`false` EXPLICIT) leaves the bar", () => {
    const ofBar = recursosDaBarra([
      withKey(true, "ligada"),
      withKey(false, "desligada"),
      withKey(null, "sem-valor"),
      withKey(undefined, "sem-chave"),
    ]);
    expect(ofBar.map((r) => r.id)).toEqual(["ligada", "sem-valor", "sem-chave"]);
  });

  it("ABSENT or null marking appears: default on for those who have never touched", () => {


    const old = [
      { id: "a", title: "a", body: "" },
      { id: "b", title: "b", body: "", mostrar_na_barra: null },
    ] as unknown as Recurso[];
    expect(recursosDaBarra(old)).toHaveLength(2);
  });
});

describe("Visible resources — the collection count", () => {
  it("collected with more than one line: shows the line and counts the rest", () => {
    const { visiveis: visible, restantes } = recursosVisiveis(MANY, false);
    expect(visible).toHaveLength(RECURSOS_VISIVEIS_RECOLHIDA);
    expect(restantes).toBe(MANY.length - RECURSOS_VISIVEIS_RECOLHIDA);
  });

  it("open shows them all and there is nothing left to tell", () => {
    const { visiveis: visible, restantes } = recursosVisiveis(MANY, true);
    expect(visible).toHaveLength(MANY.length);
    expect(restantes).toBe(0);
  });

  it("fits the line: nothing to open — avoids 'more (0)'", () => {
    const { visiveis: visible, restantes } = recursosVisiveis(MANY.slice(0, 3), false);
    expect(visible).toHaveLength(3);
    expect(restantes).toBe(0);
  });
});

describe("BarraDeRecursos — marking and collection on the screen (#3282)", () => {
  it("unchecked disappears from the bar and CONTINUES in the shortcut /", () => {
    renderComposer();

    const bar = screen.getByTestId("barra-de-recursos");

    expect(within(bar).queryByRole("button", { name: /só por atalho/i })).toBeNull();

    expect(within(bar).getByRole("button", { name: /boas vindas/i })).toBeInTheDocument();


    fireEvent.change(screen.getByLabelText(/Message/i), { target: { value: "/" } });
    const menu = screen.getByRole("listbox");
    expect(within(menu).getByText("Só por atalho")).toBeInTheDocument();
    expect(within(menu).getByText("Boas vindas")).toBeInTheDocument();
  });

  it("collapsed shows a line with 'more (N)', and the open survives on reload for the SAME user", () => {
    const { unmount } = render(
      <BarraDeRecursos recursos={MANY} onEscolher={vi.fn()} usuarioId="u-1" />,
    );
    const bar = screen.getByTestId("barra-de-recursos");

    expect(within(bar).getAllByRole("button")).toHaveLength(RECURSOS_VISIVEIS_RECOLHIDA + 1);
    const more = within(bar).getByRole("button", { name: "more (2)" });
    expect(within(bar).queryByRole("button", { name: /Resposta 8/i })).toBeNull();


    fireEvent.click(more);
    const open = screen.getByTestId("barra-de-recursos");
    expect(within(open).getByRole("button", { name: /Resposta 8/i })).toBeInTheDocument();
    expect(within(open).queryByRole("button", { name: /mais \(/i })).toBeNull();


    unmount();
    render(<BarraDeRecursos recursos={MANY} onEscolher={vi.fn()} usuarioId="u-1" />);
    const recarregada = screen.getByTestId("barra-de-recursos");
    expect(within(recarregada).getByRole("button", { name: /Resposta 8/i })).toBeInTheDocument();
    expect(within(recarregada).queryByRole("button", { name: /mais \(/i })).toBeNull();
  });

  it("pickup memory is PER user", () => {

    gravarBarraAberta(window.localStorage, chaveDaBarra("u-1"), true);
    expect(lerBarraAberta(window.localStorage, chaveDaBarra("u-1"))).toBe(true);
    expect(lerBarraAberta(window.localStorage, chaveDaBarra("u-2"))).toBe(false);
  });
});

describe("Composer + pre-made resources: the draft that is already in the field (#3354)", () => {
  const DRAFT = "Oi Ana, já confirmo o horário com a equipe";
  const HINT_OF_ALWAYS = "Prepares in the composer — you review and send";

  function write(value: string) {
    const field = screen.getByLabelText(/Message/i);
    fireEvent.change(field, { target: { value: value } });
    return field;
  }

  it("(g) TEXT with draft feature: the draft stays on, and the button tells you why it is off", () => {
    renderComposer();
    const field = write(DRAFT);

    const button = screen.getByRole("button", { name: /boas vindas/i });
    fireEvent.click(button);


    expect(field).toHaveValue(DRAFT);
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("title", expect.stringContaining("replaces the text in the field"));


    write("");
    expect(button).toBeEnabled();
  });

  it.each([
    ["IMAGEM", /tabela de preços/i],
    ["Audio", /áudio preço/i],
  ])(
    "(h) %s feature with draft: the field is not reset and nothing enters the queue",
    async (_, name) => {
      renderComposer();
      const field = write(DRAFT);

      fireEvent.click(screen.getByRole("button", { name: name }));

      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      expect(field).toHaveValue(DRAFT);
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining("/midias/"));
    },
  );

  it("(i) empty field or with only `/` in progress: the bar remains on and changes the command, such as the menu", () => {
    renderComposer();
    const button = screen.getByRole("button", { name: /boas vindas/i });
    expect(button).toBeEnabled();

    write("/boa");
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(screen.getByLabelText(/Message/i)).toHaveValue("Hi Ana, how are you?");
  });

  it("(j) blocked answer with text in the field: the tip does not tell you to delete what the blocked field does not leave", () => {


    renderComposer({ janelaFechada: "Janela de 24h fechada", initialDraft: DRAFT });

    const button = screen.getByRole("button", { name: /boas vindas/i });
    expect(screen.getByLabelText(/Message/i)).toBeDisabled();
    expect(button).toBeDisabled();

    expect(button).toHaveAttribute("title", HINT_OF_ALWAYS);
  });
});

describe("Composer + features: click injects, operator decides the rest (#2833)", () => {
  function field() {
    return screen.getByLabelText(/Message/i) as HTMLTextAreaElement;
  }

  it("(e) typing over the injected text: Send takes the EDITED text, and nothing comes out before", () => {
    renderComposer();

    fireEvent.click(screen.getByRole("button", { name: /boas vindas/i }));
    expect(field().value).toBe("Hi Ana, how are you?");


    const edited = `${field().value} O horário é 14h.`;
    fireEvent.change(field(), { target: { value: edited } });
    expect(field().value).toBe(edited);

    expect(sendMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(sendMock).toHaveBeenCalledTimes(1);

    expect(sendMock.mock.calls[0]?.[0]).toMatchObject({ body: edited, type: "text" });
  });

  it("(k) audio: canceling the preview does not send, does not increase bytes and releases the next choice", async () => {
    renderComposer();

    fireEvent.click(screen.getByRole("button", { name: /áudio preço/i }));
    const queue = await screen.findByRole("dialog");
    fireEvent.click(within(queue).getByRole("button", { name: "Cancel" }));


    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sendMock).not.toHaveBeenCalled();
    expect(postMock).not.toHaveBeenCalled();


    fireEvent.click(screen.getByRole("button", { name: /áudio preço/i }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("(l) ⭐ control: the `/` and slash deliver the SAME text to the same contact", () => {
    renderComposer();

    fireEvent.click(screen.getByRole("button", { name: /boas vindas/i }));
    const byBar = field().value;


    fireEvent.change(field(), { target: { value: "" } });
    fireEvent.change(field(), { target: { value: "/boas" } });
    fireEvent.click(within(screen.getByRole("listbox")).getByText("Boas vindas"));
    const byMenu = field().value;



    expect(byBar).toBe("Hi Ana, how are you?");
    expect(byMenu).toBe(byBar);
    expect(sendMock).not.toHaveBeenCalled();
  });
});
