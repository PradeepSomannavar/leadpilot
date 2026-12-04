import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const sendMock = vi.fn();
const postMock = vi.fn();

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
  useMessageTemplates: () => ({ data: [], isLoading: false }),
}));
vi.mock("@/hooks/inbox/useDraftReply", () => ({
  useDraftReply: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/lib/api/client", () => ({
  apiClient: { post: (...args: unknown[]) => postMock(...args) as Promise<unknown> },
}));

import { Composer } from "@/components/inbox/Composer";
import type { AvisoDeRascunho } from "@/lib/inbox/rascunho-sugerido";

it("contact response preview shows name without raw vCard", () => {
  renderComposer({ respondendo: {
    id: "c1", direction: "inbound", type: "contact", metadata: {},
    body: "BEGIN:VCARD\nFN:Rafa Baldin\nTEL:+5511999999999\nEND:VCARD",
  } });
  expect(screen.getByText("Rafa Baldin")).toBeInTheDocument();
  expect(screen.queryByText(/BEGIN:VCARD/)).toBeNull();
});

const CONV = "aaaaaaaa-1111-4000-8000-000000000001";
const DRAFT = "aaaaaaaa-2222-4000-8000-000000000001";

const suggested: AvisoDeRascunho = {
  conversationId: CONV,
  leitura: {
    estado: "sugerido",
    draftId: DRAFT,
    conversationId: CONV,
    texto: "Sua cobrança venceu hoje.",
    origem: "erp",
  },
};

function renderComposer(props: Record<string, unknown> = {}) {
  const qc = new QueryClient();
  return render(
    <QueryClientProvider client={qc}>
      <Composer conversationId={CONV} {...props} />
    </QueryClientProvider>,
  );
}


function sendsWithSuccess() {
  sendMock.mockImplementation((argsLocal: unknown, op?: { onSuccess?: () => void }) => {
    op?.onSuccess?.();
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  sendMock.mockReset();
  postMock.mockResolvedValue({ data: { consumido: true } });
});

describe("Composer + suggested draft", () => {
  it("opens with the text in the field and the original notice — without having sent anything", () => {
    renderComposer({ initialDraft: suggested.leitura.estado === "sugerido" ? suggested.leitura.texto : "", rascunho: suggested });

    expect(screen.getByLabelText(/Message/i)).toHaveValue("Sua cobrança venceu hoje.");
    expect(screen.getByTestId("aviso-rascunho")).toHaveTextContent(/Text suggested by/i);
    expect(screen.getByTestId("aviso-rascunho")).toHaveTextContent(/Review before sending/i);

    expect(sendMock).not.toHaveBeenCalled();
    expect(postMock).not.toHaveBeenCalled();
  });

  it("the sending only happens with the click, and then the draft is consumed with the right id", () => {
    sendsWithSuccess();
    renderComposer({
      initialDraft: suggested.leitura.estado === "sugerido" ? suggested.leitura.texto : "",
      rascunho: suggested,
    });

    fireEvent.click(screen.getByRole("button", { name: /^Send$/i }));

    expect(sendMock).toHaveBeenCalledWith(
      expect.objectContaining({ conversation_id: CONV, body: "Sua cobrança venceu hoje." }),
      expect.anything(),
    );
    expect(postMock).toHaveBeenCalledWith(`/api/v1/conversations/${CONV}/drafts/consume`, {
      draft_id: DRAFT,
    });

    expect(screen.queryByTestId("aviso-rascunho")).not.toBeInTheDocument();
  });

  it("FAILED submission does not consume the draft — the warning remains", () => {
    sendMock.mockImplementation(() => {

    });
    renderComposer({
      initialDraft: suggested.leitura.estado === "sugerido" ? suggested.leitura.texto : "",
      rascunho: suggested,
    });

    fireEvent.click(screen.getByRole("button", { name: /^Send$/i }));

    expect(postMock).not.toHaveBeenCalled();
    expect(screen.getByTestId("aviso-rascunho")).toBeInTheDocument();
  });

  it("expired draft: EMPTY field and warning saying why", () => {
    renderComposer({
      rascunho: {
        conversationId: CONV,
        leitura: { estado: "indisponivel", motivo: "expirado" },
      },
    });

    expect(screen.getByLabelText(/Message/i)).toHaveValue("");
    expect(screen.getByTestId("aviso-rascunho")).toHaveTextContent(/The suggested text expired\./i);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("internal note does not consume the draft (only the ANSWER uses the text)", () => {
    sendsWithSuccess();
    renderComposer({
      initialDraft: suggested.leitura.estado === "sugerido" ? suggested.leitura.texto : "",
      rascunho: suggested,
    });

    fireEvent.click(screen.getByRole("button", { name: /Internal note/i }));

    expect(screen.queryByTestId("aviso-rascunho")).not.toBeInTheDocument();
    expect(postMock).not.toHaveBeenCalled();
  });
});
