import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const sendMock = vi.fn();
const createNoteMock = vi.fn();

vi.mock("@/hooks/inbox/useSendMessage", () => ({
  useSendMessage: () => ({ mutate: sendMock, isPending: false }),
}));
vi.mock("@/hooks/inbox/useCreateNote", () => ({
  useCreateNote: () => ({ mutate: createNoteMock, isPending: false }),
}));
vi.mock("@/hooks/inbox/useUploadMedia", () => ({
  useUploadMedia: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useMessageTemplates", () => ({

  useGruposDeRespostas: () => ({ data: [] }),
  useMessageTemplates: () => ({ data: [], isLoading: false }),
}));
vi.mock("@/hooks/inbox/useDraftReply", () => ({
  useDraftReply: () => ({ mutate: vi.fn(), isPending: false }),
}));

import { Composer } from "@/components/inbox/Composer";

function renderComposer(props: Partial<ComponentProps<typeof Composer>> = {}) {
  const qc = new QueryClient();
  return render(
    <QueryClientProvider client={qc}>
      <Composer conversationId="conv-1" {...props} />
    </QueryClientProvider>,
  );
}

describe("Composer + literal name wildcard (#2744)", () => {
  beforeEach(() => {
    sendMock.mockClear();
    createNoteMock.mockClear();
  });

  it("(a) response with `{{primeiro_nome}}` and unnamed contact: block the sending and show the reason", () => {
    renderComposer({ contactName: null, contactDisplayName: null });
    const field = screen.getByLabelText(/Message/i);

    fireEvent.change(field, { target: { value: "Oi {{primeiro_nome}}, segue o catálogo!" } });

    fireEvent.keyDown(field, { key: "Enter" });

    expect(sendMock).not.toHaveBeenCalled();
    expect(screen.getByTestId("aviso-curinga-literal")).toBeInTheDocument();

    expect(field).not.toBeDisabled();
  });

  it("(b) the SAME text in an internal note passes: the note goes to the team", () => {
    renderComposer({ contactName: null, contactDisplayName: null });
    fireEvent.click(screen.getByRole("button", { name: /Internal note/i }));

    const field = screen.getByPlaceholderText(/Internal note/i);
    fireEvent.change(field, { target: { value: "Cliente sem nome — {{nome}} ficou literal" } });
    fireEvent.click(screen.getByRole("button", { name: /^Send$/i }));

    expect(createNoteMock).toHaveBeenCalledWith(
      expect.objectContaining({ conversation_id: "conv-1" }),
      expect.anything(),
    );
    expect(sendMock).not.toHaveBeenCalled();

    expect(screen.queryByTestId("aviso-curinga-literal")).not.toBeInTheDocument();
  });

  it("(c) contact WITH name: nothing barred — the wildcard resolves and the answer comes out", () => {
    renderComposer({ contactName: "Rafael Melgaço" });
    const field = screen.getByLabelText(/Message/i);

    fireEvent.change(field, { target: { value: "Hi {{nome}}, how are you?" } });
    fireEvent.click(screen.getByRole("button", { name: /^Send$/i }));

    expect(sendMock).toHaveBeenCalled();
    expect(screen.queryByTestId("aviso-curinga-literal")).not.toBeInTheDocument();
  });

  it("(c') contact without name but WITH display_name of people: also not bar", () => {
    renderComposer({ contactName: null, contactDisplayName: "Ana Paula" });
    const field = screen.getByLabelText(/Message/i);

    fireEvent.change(field, { target: { value: "Oi {{primeiro_nome}}" } });
    fireEvent.click(screen.getByRole("button", { name: /^Send$/i }));

    expect(sendMock).toHaveBeenCalled();
    expect(screen.queryByTestId("aviso-curinga-literal")).not.toBeInTheDocument();
  });

  it("(d) unknown key does not slash: raw `{{codigo}}` follows as text", () => {
    renderComposer({ contactName: null, contactDisplayName: null });
    const field = screen.getByLabelText(/Message/i);

    fireEvent.change(field, { target: { value: "Seu cupom é {{codigo}}" } });
    fireEvent.click(screen.getByRole("button", { name: /^Send$/i }));

    expect(sendMock).toHaveBeenCalled();
    expect(screen.queryByTestId("aviso-curinga-literal")).not.toBeInTheDocument();
  });

  it("deleting the literal unlocks sending: the warning disappears and the response comes out", () => {
    renderComposer({ contactName: null, contactDisplayName: null });
    const field = screen.getByLabelText(/Message/i);

    fireEvent.change(field, { target: { value: "Oi {{primeiro_nome}}" } });
    expect(screen.getByTestId("aviso-curinga-literal")).toBeInTheDocument();

    fireEvent.change(field, { target: { value: "Oi, tudo bem?" } });
    expect(screen.queryByTestId("aviso-curinga-literal")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Send$/i }));
    expect(sendMock).toHaveBeenCalled();
  });
});
