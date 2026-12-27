import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  ordem: [] as string[],
  post: vi.fn(),
  patch: vi.fn(),
  del: vi.fn(),
  upload: vi.fn(),
  alerta: vi.fn(),
}));

vi.mock("sonner", () => ({ toast: { error: h.alerta, success: vi.fn() } }));

vi.mock("@/lib/api/client", () => ({
  apiClient: {
    post: async (url: string, body: unknown) => {
      h.ordem.push("post");
      return h.post(url, body);
    },
    patch: async (url: string, body: unknown) => {
      h.ordem.push("patch");
      return h.patch(url, body);
    },
    delete: async (url: string) => {
      h.ordem.push("delete");
      return h.del(url);
    },
  },
}));
vi.mock("@/hooks/templates/useUploadTemplateMedia", () => ({
  useUploadTemplateMedia: () => ({
    isPending: false,
    mutateAsync: async (args: { templateId: string; file: File }) => {
      h.ordem.push(`upload:${args.file.name}`);
      return h.upload(args);
    },
  }),
}));

import { TemplateFormDialog } from "@/app/app/templates/_components/TemplateFormDialog";

const ORG = "11111111-1111-4111-8111-111111111111";
const TPL = "22222222-2222-4222-8222-222222222222";
const audio = (n: number) => ({
  storage_path: `${ORG}/templates/${TPL}/0000000${n}-0000-4000-8000-000000000000.ogg`,
  media_mime: "audio/ogg",
  media_size_bytes: 3,
});
const fileLocal = (name: string, type: string) => new File([new Uint8Array([1, 2, 3])], name, { type });

function openLocal(template: Record<string, unknown> | null) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TemplateFormDialog open onOpenChange={() => {}} canShare={false} template={template as never} />
    </QueryClientProvider>,
  );
}

const chooseAudio = (file: File) =>
  fireEvent.change(document.getElementById("tpl-audio")!, { target: { files: [file] } });

beforeEach(() => {
  h.alerta.mockReset();
  h.ordem = [];
  h.post.mockReset();
  h.patch.mockReset();
  h.patch.mockImplementation(async (urlLocal: string, body: { midias?: unknown; midias_esperadas: unknown }) => ({
    data: { midias: body.midias ?? body.midias_esperadas },
  }));
  h.del.mockReset();
  h.upload.mockReset();
});

describe("quick audio response: form does not create what route will refuse (#2833)", () => {
  it("(a) M4A is rejected when choosing: no template is created", async () => {
    openLocal(null);
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Boas-vindas" } });
    chooseAudio(fileLocal("gravacao.m4a", "audio/mp4"));
    fireEvent.submit(screen.getByLabelText("Title").closest("form")!);

    await new Promise((r) => setTimeout(r, 20));
    expect(h.post).not.toHaveBeenCalled();
    expect(h.upload).not.toHaveBeenCalled();
  });

  it("(b) the upload fails to create: keeps the line for checking/editing", async () => {
    openLocal(null);
    h.post.mockResolvedValue({ data: { id: TPL } });
    h.upload.mockRejectedValue(new Error("unsupported_media_type"));
    h.del.mockResolvedValue(undefined);

    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Boas-vindas" } });
    chooseAudio(fileLocal("voz.ogg", "audio/ogg"));
    fireEvent.submit(screen.getByLabelText("Title").closest("form")!);

    await waitFor(() => expect(h.ordem).toEqual(["post", "upload:voz.ogg"]));
    expect(h.del).not.toHaveBeenCalled();
  });

  it.each(["confirmação perdida", "409 com writer vencedor"])(
    "creation with %s saves the line/bytes and closes without recreating",
    async (result) => {
      let row: { midias: ReturnType<typeof audio>[] } | null = { midias: [] };
      const objects = new Map<string, string>();
      h.post.mockResolvedValue({ data: { id: TPL, midias: [] } });
      h.upload.mockImplementation(async () => {


        row!.midias = [audio(2)];
        objects.set(audio(2).storage_path, "bytes persistidos");
        throw new Error(result);
      });
      h.del.mockImplementation(async () => { row = null; objects.clear(); });
      function Screen() {
        const [open, setOpen] = useState(true);
        return <TemplateFormDialog open={open} onOpenChange={setOpen} canShare={false} />;
      }
      render(<QueryClientProvider client={new QueryClient()}><Screen /></QueryClientProvider>);
      fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Boas-vindas" } });
      chooseAudio(fileLocal("voz.ogg", "audio/ogg"));
      fireEvent.submit(screen.getByLabelText("Title").closest("form")!);

      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(h.del).not.toHaveBeenCalled();
      expect(row?.midias).toEqual([audio(2)]);
      expect(objects.get(audio(2).storage_path)).toBe("bytes persistidos");
      expect(h.post).toHaveBeenCalledTimes(1);
      expect(h.upload).toHaveBeenCalledTimes(1);
      expect(h.alerta).toHaveBeenCalledWith("The reply has already been created. Check the list before trying again.");
    },
  );

  it("(c) swap the audio: the replacement goes up BEFORE the PATCH, which uses the fresh response", async () => {
    openLocal({ id: TPL, title: "Voice", body: "", shortcut: null, owner_user_id: "u1", midias: [audio(1)] });
    h.upload.mockResolvedValue([audio(2)]);

    chooseAudio(fileLocal("nova.ogg", "audio/ogg"));
    fireEvent.click(screen.getByRole("button", { name: /^Save$/i }));

    await waitFor(() => expect(h.ordem).toEqual(["upload:nova.ogg", "patch"]));
    expect(h.upload.mock.calls[0]![0]).toMatchObject({
      substituirAudio: audio(1).storage_path, midiasEsperadas: [audio(1)],
    });
    const [, body] = h.patch.mock.calls[0]!;
    expect(body).toMatchObject({ midias_esperadas: [audio(2)] });
    expect(body).not.toHaveProperty("midias");
  });

  it("(c') the new audio upload fails: no PATCH, the old audio remains", async () => {
    openLocal({ id: TPL, title: "Voice", body: "", shortcut: null, owner_user_id: "u1", midias: [audio(1)] });
    h.upload.mockRejectedValue(new Error("unsupported_media_type"));

    chooseAudio(fileLocal("nova.ogg", "audio/ogg"));
    fireEvent.click(screen.getByRole("button", { name: /^Save$/i }));

    await waitFor(() => expect(h.ordem).toEqual(["upload:nova.ogg"]));
    await new Promise((r) => setTimeout(r, 20));
    expect(h.patch).not.toHaveBeenCalled();
  });
});
