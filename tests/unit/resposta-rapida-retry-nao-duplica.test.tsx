import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  falharNaChamada: 0,
  chamadas: 0,
}));

const uploadMock = vi.fn(async ({ file }: { file: File }) => {
  h.chamadas += 1;
  if (h.chamadas === h.falharNaChamada) throw new Error("upload_failed");
  return { storage_path: `org/conv/out-${file.name}`, media_mime: "image/jpeg", media_size_bytes: 3, kind: "image" as const };
});
const sendMock = vi.fn((vLocal: unknown, opts?: { onSuccess?: () => void }) => opts?.onSuccess?.());

vi.mock("@/hooks/inbox/useUploadMedia", () => ({
  useUploadMedia: () => ({ mutateAsync: uploadMock, isPending: false }),
}));
vi.mock("@/hooks/inbox/useSendMessage", () => ({
  useSendMessage: () => ({ mutate: sendMock, isPending: false }),
}));
vi.mock("@/hooks/inbox/useMessageTemplates", () => ({

  useGruposDeRespostas: () => ({ data: [] }),
  useMessageTemplates: () => ({
    data: [
      {
        id: "tpl-1",
        title: "Catalogo",
        body: "Veja o modelo",
        shortcut: "cat",
        owner_user_id: null,
        midias: [
          { storage_path: "o/templates/tpl-1/a.jpg", media_mime: "image/jpeg", media_size_bytes: 3 },
          { storage_path: "o/templates/tpl-1/b.jpg", media_mime: "image/jpeg", media_size_bytes: 3 },
        ],
      },
    ],
  }),
}));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  usePermission: () => true,

  usePaisDaOrgAtiva: () => null,
}));

import { Composer } from "@/components/inbox/Composer";

async function chooseTemplate() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Composer conversationId="conv-1" />
    </QueryClientProvider>,
  );
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "/cat" } });


  fireEvent.click(await within(await screen.findByRole("listbox")).findByText("Catalogo"));
  await screen.findByRole("dialog");
}

const send = () => fireEvent.click(screen.getByRole("button", { name: /^Send$/i }));
const corpos = () => sendMock.mock.calls.map(([v]) => (v as { body?: string }).body);
const files = () => uploadMock.mock.calls.map(([v]) => v.file.name);

beforeEach(() => {
  h.chamadas = 0;
  h.falharNaChamada = 0;
  uploadMock.mockClear();
  sendMock.mockClear();
  globalThis.fetch = vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({}),
    blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" }),
  })) as never;
});

describe("quick response with image — retry and remove in preview (#2526)", () => {
  it("(1) the 2nd image fails and the operator sends it again: only the 2nd image goes up again, and WITHOUT the caption", async () => {
    h.falharNaChamada = 2;
    await chooseTemplate();

    send();
    await waitFor(() => expect(uploadMock).toHaveBeenCalledTimes(2));
    expect(corpos()).toEqual(["Veja o modelo"]);
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    send();
    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(2));
    expect(files()).toEqual(["a.jpg", "b.jpg", "b.jpg"]);
    expect(corpos()).toEqual(["Veja o modelo", undefined]);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("(2) remove the 1st image in the preview: only the 2nd comes out, carrying the caption", async () => {
    await chooseTemplate();

    fireEvent.click(screen.getAllByRole("button", { name: /Remove image/i })[0]!);
    expect(screen.getAllByRole("button", { name: /Remove image/i })).toHaveLength(1);
    send();

    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1));
    expect(files()).toEqual(["b.jpg"]);
    expect(corpos()).toEqual(["Veja o modelo"]);
  });

  it("(3) remove all: the preview closes and the text returns to the field, without sending", async () => {
    await chooseTemplate();

    fireEvent.click(screen.getAllByRole("button", { name: /Remove image/i })[0]!);
    fireEvent.click(screen.getByRole("button", { name: /Remove image/i }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("Veja o modelo");
    expect(uploadMock).not.toHaveBeenCalled();
    expect(sendMock).not.toHaveBeenCalled();
  });
});
