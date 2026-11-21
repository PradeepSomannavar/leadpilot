import { readFileSync } from "node:fs";
import { join } from "node:path";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

import {
  CHANNEL_CAPABILITIES,
  CHANNEL_PROVIDER_SOCIAL,
  CHANNEL_PROVIDER_WAHA,
  PROVIDERS_DE_MENSAGEM,
  recusaNotaDeVoz,
} from "@/lib/channels/capabilities";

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
  useGruposDeRespostas: () => ({ data: [] }),
  useMessageTemplates: () => ({ data: [], isLoading: false }),
}));
vi.mock("@/hooks/inbox/useDraftReply", () => ({
  useDraftReply: () => ({ mutate: vi.fn(), isPending: false }),
}));

import { Composer } from "@/components/inbox/Composer";

function renderComposer(props: { recusaNotaDeVoz?: boolean } = {}) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <Composer conversationId="conv-1" {...props} />
    </QueryClientProvider>,
  );
}

describe("recusaNotaDeVoz — a matriz decide, canal a canal", () => {
  it.each([...PROVIDERS_DE_MENSAGEM])("%s: recusa só quando declara voiceNote none", (provider) => {
    expect(recusaNotaDeVoz(provider)).toBe(CHANNEL_CAPABILITIES[provider].voiceNote === "none");
  });

  it("a rede social recusa; o WhatsApp por QR não", () => {
    expect(recusaNotaDeVoz(CHANNEL_PROVIDER_SOCIAL)).toBe(true);
    expect(recusaNotaDeVoz(CHANNEL_PROVIDER_WAHA)).toBe(false);
  });

  it("canal ausente ou mais novo que este build fica com o microfone", () => {
    expect(recusaNotaDeVoz(null)).toBe(false);
    expect(recusaNotaDeVoz(undefined)).toBe(false);
    expect(recusaNotaDeVoz("rede_que_ainda_nao_existe")).toBe(false);
  });
});

describe("Composer — o microfone só onde a nota de voz chega", () => {
  it("canal que recusa: sem microfone, e o Enviar ocupa o lugar desabilitado", () => {
    renderComposer({ recusaNotaDeVoz: true });
    expect(screen.queryByRole("button", { name: /Record audio/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Send$/i })).toBeDisabled();
  });

  it("canal que recusa: digitar habilita o Enviar, como em qualquer canal", () => {
    renderComposer({ recusaNotaDeVoz: true });
    fireEvent.change(screen.getByLabelText(/Message/i), { target: { value: "oi" } });
    expect(screen.getByRole("button", { name: /^Send$/i })).toBeEnabled();
  });

  it("sem a marca (o padrão, e o WhatsApp): o microfone continua", () => {
    renderComposer();
    expect(screen.getByRole("button", { name: /Record audio/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Send$/i })).not.toBeInTheDocument();
  });
});

describe("Inbox — a prop vem da capability da conversa aberta", () => {
  it("o InboxLayout passa recusaNotaDeVoz(provider da conversa) ao Composer", () => {
    const fonte = readFileSync(join(process.cwd(), "components/inbox/InboxLayout.tsx"), "utf8");
    expect(fonte).toMatch(
      /recusaNotaDeVoz=\{recusaNotaDeVoz\(selectedConversation\.channel_sessions\?\.provider\)\}/,
    );
  });
});
