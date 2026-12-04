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

describe("refusalNotaDeVoz — the head office decides, channel by channel", () => {
  it.each([...PROVIDERS_DE_MENSAGEM])("%s: refuses only when declaring voiceNote none", (provider) => {
    expect(recusaNotaDeVoz(provider)).toBe(CHANNEL_CAPABILITIES[provider].voiceNote === "none");
  });

  it("the social network refuses; WhatsApp via QR does not", () => {
    expect(recusaNotaDeVoz(CHANNEL_PROVIDER_SOCIAL)).toBe(true);
    expect(recusaNotaDeVoz(CHANNEL_PROVIDER_WAHA)).toBe(false);
  });

  it("channel missing or newer than this build gets the microphone", () => {
    expect(recusaNotaDeVoz(null)).toBe(false);
    expect(recusaNotaDeVoz(undefined)).toBe(false);
    expect(recusaNotaDeVoz("rede_que_ainda_nao_existe")).toBe(false);
  });
});

describe("Composer — the microphone only where the voice note arrives", () => {
  it("channel that refuses: no microphone, and Send occupies the disabled place", () => {
    renderComposer({ recusaNotaDeVoz: true });
    expect(screen.queryByRole("button", { name: /Record audio/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Send$/i })).toBeDisabled();
  });

  it("channel that refuses: typing enables Send, as with any channel", () => {
    renderComposer({ recusaNotaDeVoz: true });
    fireEvent.change(screen.getByLabelText(/Message/i), { target: { value: "oi" } });
    expect(screen.getByRole("button", { name: /^Send$/i })).toBeEnabled();
  });

  it("without the brand (the default, and WhatsApp): the microphone continues", () => {
    renderComposer();
    expect(screen.getByRole("button", { name: /Record audio/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Send$/i })).not.toBeInTheDocument();
  });
});

describe("Inbox — the prop comes from the open conversation capability", () => {
  it("InboxLayout passes VoiceNote (conversation provider) to Composer", () => {
    const source = readFileSync(join(process.cwd(), "components/inbox/InboxLayout.tsx"), "utf8");
    expect(source).toMatch(
      /recusaNotaDeVoz=\{recusaNotaDeVoz\(selectedConversation\.channel_sessions\?\.provider\)\}/,
    );
  });
});
