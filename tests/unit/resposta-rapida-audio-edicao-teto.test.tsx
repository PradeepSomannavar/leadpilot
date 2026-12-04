
import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { MidiaDeTemplate } from "@/lib/templates/midias";

const h = vi.hoisted(() => ({
  midias: [] as MidiaDeTemplate[],
  ordem: [] as string[],
  patch: vi.fn(),
  upload: vi.fn(),
  erro: vi.fn(),
  sucesso: vi.fn(),
  falharUpload: false,
}));

vi.mock("sonner", () => ({ toast: { error: h.erro, success: h.sucesso } }));
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    patch: async (url: string, bodyLocal: unknown) => {
      h.ordem.push("patch");
      return h.patch(url, bodyLocal);
    },
    post: vi.fn(),
  },
}));
vi.mock("@/hooks/templates/useUploadTemplateMedia", () => ({
  useUploadTemplateMedia: () => ({
    isPending: false,
    mutateAsync: async (args: { templateId: string; file: File }) => {
      h.ordem.push("upload");
      return h.upload(args);
    },
  }),
}));

import { TemplateFormDialog } from "@/app/app/templates/_components/TemplateFormDialog";
import { MOTIVO_RESPOSTA_RAPIDA_SEM_CONTEUDO } from "@/lib/inbox/resposta-rapida";

const ORG = "11111111-1111-4111-8111-111111111111";
const TPL = "22222222-2222-4222-8222-222222222222";
const media = (n: number, audio = false): MidiaDeTemplate => ({
  storage_path: `${ORG}/templates/${TPL}/0000000${n}-0000-4000-8000-000000000000.${audio ? "ogg" : "jpg"}`,
  media_mime: audio ? "audio/ogg" : "image/jpeg",
  media_size_bytes: 3,
});
const images = [1, 2, 3, 4].map((n) => media(n));
const old = media(6, true);
const newValue = media(7, true);
const copy = (list: MidiaDeTemplate[]) => list.map((m) => ({ ...m }));

function openLocal(list = [...images, old], body = "Mensagem útil") {
  h.midias = copy(list);
  const template = { id: TPL, title: "Áudio e imagens", body, shortcut: null,
    owner_user_id: "u1", midias: copy(list) };
  function Screen() {
    const [open, setOpen] = useState(true);
    return <>
      <button onClick={() => setOpen(true)}>Reabrir edição</button>
      <TemplateFormDialog open={open} onOpenChange={setOpen} canShare={false} template={template} />
    </>;
  }
  render(<QueryClientProvider client={new QueryClient()}><Screen /></QueryClientProvider>);
}

const save = () => fireEvent.click(screen.getByRole("button", { name: /^Save$/i }));
const choose = () => fireEvent.change(document.getElementById("tpl-audio")!, {
  target: { files: [new File([new Uint8Array([1, 2, 3])], "voz nova ç +%.ogg", { type: "audio/ogg" })] },
});

beforeEach(() => {
  vi.clearAllMocks();
  h.ordem = [];
  h.falharUpload = false;
  h.patch.mockReset();
  h.upload.mockReset();
  h.patch.mockImplementation(async (urlLocal: string, bodyLocal: { midias?: MidiaDeTemplate[] }) => {
    if (bodyLocal.midias) h.midias = copy(bodyLocal.midias);
    return { data: { id: TPL, midias: copy(h.midias) } };
  });


  h.upload.mockImplementation(async (args: { substituirAudio?: string }) => {
    if (h.falharUpload) throw new Error("upload_failed");
    if (args.substituirAudio) {
      const index = h.midias.findIndex((m) => m.storage_path === args.substituirAudio);
      if (index < 0) throw new Error("conflict");
      h.midias = h.midias.map((m, i) => i === index ? newValue : m);
    } else {
      if (h.midias.length >= 5) throw new Error("limite_de_midias");
      h.midias = [...h.midias, newValue];
    }
    return copy(h.midias);
  });
});

describe("swapping and removing audio without losing the previous file", () => {
  it("exchange the audio of a response with five media without having to remove the image", async () => {
    openLocal();
    choose();
    save();
    await waitFor(() => expect(h.upload).toHaveBeenCalledTimes(1));
    expect(h.ordem[0]).toBe("upload");
    await waitFor(() => expect(h.sucesso).toHaveBeenCalledWith("Quick reply updated."));
    expect(h.midias).toEqual([...images, newValue]);
    expect(h.upload.mock.calls[0]![0]).toMatchObject({
      substituirAudio: old.storage_path, midiasEsperadas: [...images, old],
    });
  });

  it("removing an image and changing audio on the ceiling does not leave two recorded audios", async () => {
    openLocal();
    fireEvent.click(screen.getAllByRole("button", { name: /Remove image/i })[0]!);
    choose();
    save();
    await waitFor(() => expect(h.sucesso).toHaveBeenCalledWith("Quick reply updated."));
    expect(h.midias).toEqual([...images.slice(1), newValue]);
    expect(h.midias.filter((m) => m.storage_path.endsWith(".ogg"))).toHaveLength(1);
    expect(h.ordem).toEqual(["upload", "patch"]);
  });

  it("upload refused keeps the five old media and does not announce success", async () => {
    openLocal();
    h.falharUpload = true;
    choose();
    save();
    await waitFor(() => expect(h.upload).toHaveBeenCalledTimes(1));
    expect(h.midias).toEqual([...images, old]);
    expect(h.sucesso).not.toHaveBeenCalled();
  });

  it("persistent exchange followed by failed PATCH: retry uses the new list without uploading the audio again", async () => {
    openLocal();
    h.patch.mockRejectedValueOnce(new Error("patch_failed"));
    choose();
    save();
    await waitFor(() => expect(h.patch).toHaveBeenCalledTimes(1));
    expect(h.midias).toEqual([...images, newValue]);
    expect(h.sucesso).not.toHaveBeenCalled();
    save();
    await waitFor(() => expect(h.sucesso).toHaveBeenCalledWith("Quick reply updated."));
    expect(h.upload).toHaveBeenCalledTimes(1);
    expect(h.patch.mock.calls[1]![1]).toMatchObject({ midias_esperadas: [...images, newValue] });
    expect(h.midias).toEqual([...images, newValue]);
  });

  it("mark removal, undo and cancel do not write; reopen keeps the audio", () => {
    openLocal();
    fireEvent.click(screen.getByRole("button", { name: "Remove audio" }));
    expect(h.patch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Undo audio removal" }));
    expect(screen.getByLabelText("Quick reply audio")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove audio" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Reabrir edição" }));
    expect(screen.getByLabelText("Quick reply audio")).toBeInTheDocument();
    expect(h.patch).not.toHaveBeenCalled();
    expect(h.upload).not.toHaveBeenCalled();
    expect(h.midias).toEqual([...images, old]);
  });

  it("save removal keeps text/images and sends the expected snapshot", async () => {
    openLocal();
    fireEvent.click(screen.getByRole("button", { name: "Remove audio" }));
    save();
    await waitFor(() => expect(h.sucesso).toHaveBeenCalledWith("Quick reply updated."));
    expect(h.midias).toEqual(images);
    expect(h.patch.mock.calls[0]![1]).toMatchObject({ midias_esperadas: [...images, old] });
  });

  it("withdraw the only content is refused before writing", async () => {
    openLocal([old], "");
    fireEvent.click(screen.getByRole("button", { name: "Remove audio" }));
    save();
    await waitFor(() => expect(h.erro).toHaveBeenCalledWith(MOTIVO_RESPOSTA_RAPIDA_SEM_CONTEUDO));
    expect(h.patch).not.toHaveBeenCalled();
    expect(h.upload).not.toHaveBeenCalled();
    expect(h.midias).toEqual([old]);
  });
});
