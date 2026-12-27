import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";

import { MessageBubble } from "./MessageBubble";
import type { Message } from "@/lib/types/messaging";

function msg(over: Partial<Message> = {}): Message {
  return {
    id: "m1",
    organization_id: "org1",
    conversation_id: "c1",
    channel_session_id: "s1",
    contact_id: "ct1",
    external_id: null,
    type: "text",
    direction: "inbound",
    status: "sent",
    ack: null,
    error_code: null,
    error_message: null,
    body: "corpo da mensagem",
    media_url: null,
    media_mime: null,
    media_size_bytes: null,
    media_storage_path: null,
    sent_via: "external_device",
    sent_by_user_id: null,
    sent_at: "2026-11-10T12:00:00.000Z",
    delivered_at: null,
    read_at: null,
    metadata: {},
    edited_at: null,
    revoked_at: null,
    reply_to_message_id: null,
    created_at: "2026-11-10T12:00:00.000Z",
    ...over,
  };
}

describe("MessageBubble — links in the body (#4576)", () => {
  it("1. An https URL becomes an anchor opening a new tab with safe rel", () => {
    const url = "https://www.domtravel.com.br/orcamento?viagem=recife";
    render(<MessageBubble message={msg({ body: `Segue o orçamento: ${url}` })} />);

    const link = screen.getByRole("link", { name: url });
    expect(link).toHaveAttribute("href", url);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(link.getAttribute("rel")).toContain("noreferrer");
    expect(screen.getByText(/Segue o orçamento/)).toBeInTheDocument();
  });

  it("2. A URL without a protocol (www.) becomes an anchor to https://", () => {
    render(<MessageBubble message={msg({ body: "O site é www.domtravel.com.br hoje" })} />);

    const link = screen.getByRole("link", { name: "www.domtravel.com.br" });
    expect(link).toHaveAttribute("href", "https://www.domtravel.com.br");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
  });

  it("3. javascript: does NOT become a link — remains text", () => {
    const { container } = render(
      <MessageBubble message={msg({ body: "clique javascript:alert(1) agora" })} />,
    );

    expect(screen.queryAllByRole("link")).toHaveLength(0);
    expect(container.querySelector("a")).toBeNull();
    expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
    expect(screen.getByText(/clique javascript:alert\(1\) agora/).textContent).toBe(
      "clique javascript:alert(1) agora",
    );
  });

  it("4. A message without URLs stays plain text with newlines and spaces intact", () => {
    const bodyLocal = "Bom dia,\n  volto às 14h.\n\nObrigado!";
    const { container } = render(<MessageBubble message={msg({ body: bodyLocal })} />);

    expect(screen.queryAllByRole("link")).toHaveLength(0);
    const paragraph = container.querySelector("p.whitespace-pre-wrap");
    expect(paragraph?.textContent).toBe(bodyLocal);
  });

  it("5. A media-message caption also has clickable links", () => {
    render(
      <MessageBubble
        message={msg({
          type: "image",
          body: "Comprovante em https://pix.exemplo.com.br/b/123",
          media_url: "/api/v1/media/m1",
          media_mime: "image/jpeg",
          media_storage_path: "org1/m1.jpg",
        })}
      />,
    );

    const link = screen.getByRole("link", { name: "https://pix.exemplo.com.br/b/123" });
    expect(link).toHaveAttribute("href", "https://pix.exemplo.com.br/b/123");
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("6. HTML in the body renders as text — nothing is injected into the bubble", () => {
    const { container } = render(
      <MessageBubble message={msg({ body: "<b>negrito</b> e <script>x</script>" })} />,
    );

    expect(container.querySelector("b")).toBeNull();
    expect(container.querySelector("script")).toBeNull();
    expect(screen.getByText(/<b>negrito<\/b> e <script>x<\/script>/)).toBeInTheDocument();
  });

  it("7. An address in a clickable quote stays text because a link inside a button is a nested control", () => {
    const url = "https://www.domtravel.com.br/orcamento";
    const quoted = msg({ id: "orig", body: `veja ${url}` });
    const response = msg({ id: "m2", body: "ok", reply_to_message_id: "orig" });

    const { unmount } = render(
      <MessageBubble message={response} citada={quoted} onIrParaCitada={() => {}} />,
    );
    const button = screen.getByRole("button", { name: "Go to the quoted message" });
    expect(button.querySelector("a")).toBeNull();
    expect(button).toHaveTextContent(url);
    expect(button).toHaveAccessibleDescription(expect.stringContaining(url));
    unmount();

    render(<MessageBubble message={response} citada={quoted} />);
    expect(screen.queryByRole("button", { name: "Go to the quoted message" })).toBeNull();
    expect(screen.getByRole("link", { name: url })).toHaveAttribute("href", url);
  });
});
