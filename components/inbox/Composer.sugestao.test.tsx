import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), toastSuccess: vi.fn() }));

vi.mock("@/lib/api/client", () => ({ apiClient: { get: deps.get, post: deps.post } }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("sonner", () => ({
  toast: { success: deps.toastSuccess, error: vi.fn(), warning: vi.fn() },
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
vi.mock("@/components/inbox/composer/BarraDeRecursos", () => ({ BarraDeRecursos: () => null }));
vi.mock("@/hooks/inbox/useSendMessage", () => ({
  useSendMessage: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useCreateNote", () => ({
  useCreateNote: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useUploadMedia", () => ({
  useUploadMedia: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useMessageTemplates", () => ({
  useMessageTemplates: () => ({ data: [], isLoading: false }),
  useGruposDeRespostas: () => ({ data: [] }),
}));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({
  useAssignableMembers: () => ({ data: [] }),
}));
vi.mock("@/lib/inbox/clipboard-image", () => ({ imagemDoClipboard: () => null }));
vi.mock("@/lib/notifications/mentions", () => ({
  embutirMencoes: (body: string) => body,
  podarMencoesDaEdicao: vi.fn((_before: string, _after: string, m: unknown) => m),
  podarMencoes: (_text: string, m: unknown) => m,
  resolverMencao: () => null,
}));
vi.mock("@/lib/messaging/contact-card", () => ({ resolveSharedContact: vi.fn() }));

import { Composer } from "./Composer";

const draftLocal = (extra: Record<string, unknown> = {}) => ({
  id: "d1",
  revision: "1",
  status: "pending",
  original_body: "Oi, tudo bem?",
  edited_body: null,
  error_code: null,
  proposals: [],
  ...extra,
});

function withDrafts(drafts: unknown[]) {
  deps.get.mockResolvedValue({ data: { drafts } });
}

function renderComposer(props: Partial<ComponentProps<typeof Composer>> = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <Composer conversationId="conv-1" contactName="Rafael" {...props} />
    </QueryClientProvider>,
  );
}

const block = () => screen.queryByLabelText("Agent assistance");
const buttonsOfSuggest = () => screen.queryAllByRole("button", { name: "Suggest reply" });

beforeEach(() => {
  deps.get.mockReset();
  deps.post.mockReset();
  deps.toastSuccess.mockReset();
});

describe("The assistance strip exists only with a draft (issue #3027)", () => {
  it("⭐ Without a draft, the block is NOT mounted and ONE icon button remains", async () => {
    withDrafts([]);
    renderComposer();

    expect(await screen.findByLabelText("Suggest reply")).toBeTruthy();

    expect(block(), "o bloco 'Assistência do agente' está ocupando faixa sem rascunho").toBeNull();
    expect(screen.queryByText("Agent assistance")).toBeNull();
    expect(screen.queryByRole("button", { name: "Approve and send" })).toBeNull();
    expect(buttonsOfSuggest()).toHaveLength(1);
  });

  it("CONTROL: a draft awaiting review restores the block with text and actions", async () => {
    withDrafts([draftLocal({ status: "pending" })]);
    renderComposer();

    expect(await screen.findByText("Suggestion to review")).toBeTruthy();
    expect(block()).toBeTruthy();
    expect(screen.getByLabelText("Suggested reply")).toHaveValue("Oi, tudo bem?");
    expect(screen.getByRole("button", { name: "Approve and send" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reject" })).toBeTruthy();
    expect(buttonsOfSuggest()).toHaveLength(1);
  });

  it("CONTROL: preparing and approved drafts also retain the block", async () => {
    withDrafts([draftLocal({ status: "generating", original_body: null })]);
    const first = renderComposer();

    expect(await screen.findByText("Preparing suggestion…")).toBeTruthy();
    expect(block()).toBeTruthy();
    first.unmount();

    withDrafts([draftLocal({ status: "approved" })]);
    renderComposer();

    expect(await screen.findByText("Reply approved: waiting to send")).toBeTruthy();
    expect(block()).toBeTruthy();
    expect(buttonsOfSuggest()).toHaveLength(1);
  });

  it("CONTROL: after sending or discarding, the block leaves and the icon returns", async () => {
    for (const status of ["sent", "dismissed", "stale"]) {
      withDrafts([draftLocal({ status })]);
      const { unmount } = renderComposer();

      expect(await screen.findByLabelText("Suggest reply")).toBeTruthy();
      expect(block(), `com status ${status} o bloco continuou na tela`).toBeNull();
      expect(screen.queryByText("Agent assistance")).toBeNull();
      expect(buttonsOfSuggest()).toHaveLength(1);
      unmount();
    }
  });

  it("CONTROL: NOTE mode has neither a suggestion button nor a block", async () => {
    withDrafts([draftLocal()]);
    renderComposer({ initialMode: "note" });

    expect(block()).toBeNull();
    expect(buttonsOfSuggest()).toHaveLength(0);
    expect(deps.get).not.toHaveBeenCalled();

    await userEvent.click(screen.getByText("Reply"));
    expect(await screen.findByText("Suggestion to review")).toBeTruthy();
    expect(block()).toBeTruthy();
  });

  it("⭐ A blocked composer does not query drafts — read-only access receives GET 403", async () => {
    withDrafts([draftLocal()]);
    renderComposer({ blockedReason: "Read-only follow-up" });

    expect(await screen.findByText("Read-only follow-up")).toBeTruthy();
    expect(deps.get).not.toHaveBeenCalled();
  });

  it("⭐ Clicking the icon generates through the same POST and mounts the block", async () => {
    withDrafts([]);
    deps.post.mockResolvedValue({ data: { draft: "texto gerado" } });
    renderComposer();

    const icon = await screen.findByLabelText("Suggest reply");
    expect(block(), "o bloco já estava na tela antes de haver rascunho").toBeNull();
    withDrafts([draftLocal({ status: "pending", original_body: "Sugestão do agente" })]);
    await userEvent.click(icon);

    await waitFor(() =>
      expect(deps.post).toHaveBeenCalledWith("/api/v1/conversations/conv-1/draft-reply", {}),
    );
    expect(await screen.findByText("Suggestion to review")).toBeTruthy();
    expect(screen.getByLabelText("Suggested reply")).toHaveValue("Sugestão do agente");
    expect(buttonsOfSuggest()).toHaveLength(1);
  });

  it("⭐ Rejection confirmation survives the departing block as a toast", async () => {
    withDrafts([draftLocal({ status: "pending" })]);
    deps.post.mockResolvedValue({ data: {} });
    renderComposer();

    await screen.findByText("Suggestion to review");
    withDrafts([draftLocal({ status: "dismissed" })]);
    await userEvent.click(screen.getByRole("button", { name: "Reject" }));

    await waitFor(() =>
      expect(deps.toastSuccess).toHaveBeenCalledWith(
        "Suggestion rejected. Your feedback will be used for the next suggestion.",
      ),
    );
    expect(await screen.findByLabelText("Suggest reply")).toBeTruthy();
    expect(block()).toBeNull();
    expect(deps.post).toHaveBeenCalledWith("/api/v1/ai/replies/d1", {
      action: "reject",
      revision: "1",
      body: "Oi, tudo bem?",
      feedback: "",
    });
  });
});
