import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const sendMock = vi.fn();
const uploadMock = vi.fn();
const getMock = vi.fn();
const fetchMock = vi.fn();

const ORG = "11111111-1111-4111-8111-111111111111";
const ONLY_AUDIO_ID = "dddddddd-1111-4111-8111-111111111111";
const AUDIO_IMAGE_ID = "eeeeeeee-2222-4222-8222-222222222222";
const IMAGE_AUDIO_ID = "ffffffff-3333-4333-8333-333333333333";

const audio = (id: string) => ({
  storage_path: `${ORG}/templates/${id}/0a0b0c0d-0000-4000-8000-00000000000a.ogg`,
  media_mime: "audio/ogg",
  media_size_bytes: 1234,
});
const image = (id: string) => ({
  storage_path: `${ORG}/templates/${id}/0a0b0c0d-0000-4000-8000-00000000000b.jpg`,
  media_mime: "image/jpeg",
  media_size_bytes: 4321,
});

const RESOURCES = [
  {
    id: ONLY_AUDIO_ID,
    title: "Áudio com recado",
    body: "Ouve o áudio, {{primeiro_nome}}",
    shortcut: null,
    owner_user_id: null,
    midias: [audio(ONLY_AUDIO_ID)],
  },
  {
    id: AUDIO_IMAGE_ID,
    title: "Áudio e tabela",
    body: "Segue a tabela",
    shortcut: null,
    owner_user_id: null,
    midias: [audio(AUDIO_IMAGE_ID), image(AUDIO_IMAGE_ID)],
  },
  {
    id: IMAGE_AUDIO_ID,
    title: "Tabela e áudio",
    body: "Olha a tabela",
    shortcut: null,
    owner_user_id: null,
    midias: [image(IMAGE_AUDIO_ID), audio(IMAGE_AUDIO_ID)],
  },
];

vi.mock("@/hooks/inbox/useSendMessage", () => ({
  useSendMessage: () => ({ mutate: sendMock, isPending: false }),
}));
vi.mock("@/hooks/inbox/useCreateNote", () => ({
  useCreateNote: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useUploadMedia", () => ({
  useUploadMedia: () => ({ mutateAsync: uploadMock, isPending: false }),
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
    post: vi.fn(),
    get: (...args: unknown[]) => getMock(...args) as Promise<unknown>,
  },
}));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  usePermission: () => true,

  usePaisDaOrgAtiva: () => null,
}));

import { Composer } from "@/components/inbox/Composer";

const CONV = "aaaaaaaa-3333-4000-8000-000000000001";

function renderComposer() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <Composer conversationId={CONV} contactName="Ana" />
    </QueryClientProvider>,
  );
}


function sent() {
  return sendMock.mock.calls.map(([data]) => {
    const { type, body } = data as { type: string; body?: string };
    return { type, body };
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  getMock.mockResolvedValue({ data: [], meta: { has_more: false } });
  fetchMock.mockResolvedValue({
    ok: true,
    blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: "application/octet-stream" }),
  });
  vi.stubGlobal("fetch", fetchMock);
  uploadMock.mockImplementation(async ({ file }: { file: File }) => ({
    kind: file.type.startsWith("audio/") ? "audio" : "image",
    storage_path: `${ORG}/conv/${file.name}`,
    media_mime: file.type,
    media_size_bytes: file.size,
  }));
  sendMock.mockImplementation((dataLocal: unknown, options?: { onSuccess?: () => void }) => {
    options?.onSuccess?.();
  });
});

describe("Composer: the subtitle only goes with the attachment that carries it (#3151)", () => {
  it("(a) AUDIO ONLY quick response: the body stays on the field and the audio comes out without text", async () => {
    renderComposer();

    fireEvent.click(screen.getByRole("button", { name: /áudio com recado/i }));

    const queue = await screen.findByRole("dialog");
    expect(within(queue).queryByLabelText("Caption")).toBeNull();
    expect(screen.getByLabelText(/Message/i)).toHaveValue("Ouve o áudio, Ana");

    await act(async () => {
      fireEvent.click(within(queue).getByRole("button", { name: "Send" }));
    });

    expect(sent()).toEqual([{ type: "audio", body: undefined }]);
  });

  it("(b) queue [audio, image]: the text travels with the IMAGE, not with the first in the queue", async () => {
    renderComposer();

    fireEvent.click(screen.getByRole("button", { name: /áudio e tabela/i }));

    const queue = await screen.findByRole("dialog");
    expect(within(queue).getByLabelText("Caption")).toHaveValue("Segue a tabela");

    await act(async () => {
      fireEvent.click(within(queue).getByRole("button", { name: "Send" }));
    });

    expect(sent()).toEqual([
      { type: "audio", body: undefined },
      { type: "image", body: "Segue a tabela" },
    ]);
  });

  it("(c) row [image, audio] without the image: the text returns to the field and the dialogue continues with the audio", async () => {
    renderComposer();

    fireEvent.click(screen.getByRole("button", { name: /tabela e áudio/i }));

    const queue = await screen.findByRole("dialog");
    expect(within(queue).getByLabelText("Caption")).toHaveValue("Olha a tabela");
    expect(screen.getByLabelText(/Message/i)).toHaveValue("");


    const [removeCover] = within(queue).getAllByRole("button", { name: "Remove image" });
    if (!removeCover) throw new Error("o diálogo não mostrou o botão de remover a capa");
    fireEvent.click(removeCover);
    await act(async () => {
      await new Promise((ready) => requestAnimationFrame(() => ready(null)));
    });

    const field = screen.getByLabelText(/Message/i);
    expect(field).toHaveValue("Olha a tabela");
    expect(field).not.toHaveFocus();
    const remaining = screen.getByRole("dialog");
    expect(within(remaining).queryByLabelText("Caption")).toBeNull();
    expect(sendMock).not.toHaveBeenCalled();
  });
});
