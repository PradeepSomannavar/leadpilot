import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  ordem: [] as string[],
  patch: vi.fn(),
  upload: vi.fn(),
}));

vi.mock("@/lib/api/client", () => ({
  apiClient: {
    patch: async (url: string, body: unknown) => {
      h.ordem.push("patch");
      return h.patch(url, body);
    },
    post: vi.fn(),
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
const media = (n: number) => ({
  storage_path: `${ORG}/templates/${TPL}/0000000${n}-0000-4000-8000-000000000000.jpg`,
  media_mime: "image/jpeg",
  media_size_bytes: 3,
});
const png = (name: string) => new File([new Uint8Array([0x89, 0x50])], name, { type: "image/png" });

function open(qty: number) {
  const template = {
    id: TPL,
    title: "Catalogo",
    body: "Veja o modelo",
    shortcut: null,
    owner_user_id: "u1",
    midias: Array.from({ length: qty }, (_, i) => media(i + 1)),
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TemplateFormDialog open onOpenChange={() => {}} canShare={false} template={template} />
    </QueryClientProvider>,
  );
}

const choose = (...files: File[]) =>
  fireEvent.change(document.getElementById("tpl-midias")!, { target: { files } });
const save = () => fireEvent.click(screen.getByRole("button", { name: /^Save$/i }));

beforeEach(() => {
  h.ordem = [];
  h.patch.mockReset();
  h.patch.mockImplementation(async (urlLocal: string, body: { midias?: unknown; midias_esperadas: unknown }) => ({
    data: { midias: body.midias ?? body.midias_esperadas },
  }));
  h.upload.mockReset();
});

describe("editing quick response images (#2526)", () => {
  it("(1) changing an image in a full template: the PATCH that removes it goes BEFORE the upload", async () => {
    open(5);
    h.upload.mockResolvedValue([media(2), media(3), media(4), media(5), media(6)]);

    fireEvent.click(screen.getAllByRole("button", { name: /Remove image/i })[0]!);
    choose(png("nova.png"));
    save();

    await waitFor(() => expect(h.ordem).toEqual(["patch", "upload:nova.png"]));
    const [, body] = h.patch.mock.calls[0]!;
    expect((body as { midias: { storage_path: string }[] }).midias.map((m) => m.storage_path)).toEqual(
      [2, 3, 4, 5].map((n) => media(n).storage_path),
    );
  });

  it("(2) the 2nd upload fails: saving again only uploads the 2nd one, and does not remove it again", async () => {
    open(2);
    h.upload
      .mockResolvedValueOnce([media(2), media(7)])
      .mockRejectedValueOnce(new Error("upload_failed"))
      .mockResolvedValueOnce([media(2), media(7), media(8)]);

    fireEvent.click(screen.getAllByRole("button", { name: /Remove image/i })[0]!);
    choose(png("a.png"), png("b.png"));
    save();
    await waitFor(() => expect(h.ordem).toEqual(["patch", "upload:a.png", "upload:b.png"]));

    save();
    await waitFor(() => expect(h.ordem).toHaveLength(5));
    expect(h.ordem.slice(3)).toEqual(["patch", "upload:b.png"]);
    expect(h.patch.mock.calls[1]![1]).not.toHaveProperty("midias");
  });
});
