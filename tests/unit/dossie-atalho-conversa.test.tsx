import { readFileSync } from "node:fs";

import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { DossierConversation } from "@/components/kanban/ConversationInDossier";

vi.mock("next/link", () => ({
  default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...p}>
      {children}
    </a>
  ),
}));

const conversation = {
  id: "conv-1",
  preview: "Gracias 🤝",
  last_message_at: "2026-08-10T15:56:00Z",
  unread: 3,
};

describe("the door to conversation", () => {
  it("points to the RIGHT conversation, not the generic inbox", () => {


    render(<DossierConversation conversa={conversation} />);
    expect(screen.getByRole("link")).toHaveAttribute("href", "/app/inbox?id=conv-1");
  });

  it("shows the last message — otherwise clicking is a gamble", () => {
    render(<DossierConversation conversa={conversation} />);
    expect(screen.getByText("Gracias 🤝")).toBeInTheDocument();
  });

  it("shows the NUMBER of unreads, not a dot", () => {

    render(<DossierConversation conversa={conversation} />);
    expect(screen.getByLabelText("3 unread")).toHaveTextContent("3");
  });

  it("without unread, don't create a zero", () => {
    render(<DossierConversation conversa={{ ...conversation, unread: 0 }} />);
    expect(screen.queryByText("0")).not.toBeInTheDocument();
  });

  it("conversation without preview still opens — the text is extra, the destination is the point", () => {
    render(<DossierConversation conversa={{ ...conversation, preview: null }} />);
    expect(screen.getByRole("link")).toHaveAttribute("href", "/app/inbox?id=conv-1");
  });

  it("business WITHOUT conversation does not yield anything", () => {


    const { container } = render(<DossierConversation conversa={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("the link that disappears without noise", () => {
  it("the dossier ASSEMBLES the block — the component alone does not open any doors", () => {
    const source = readFileSync("components/kanban/LeadDossier.tsx", "utf8");
    expect(source, "o dossiê não monta o bloco da conversa").toMatch(
      /<DossierConversation\s+conversa=\{lead\.conversa\}/,
    );
  });

  it("and the block comes BEFORE the timeline that announces the channel", () => {


    const source = readFileSync("components/kanban/LeadDossier.tsx", "utf8");
    expect(source.indexOf("<DossierConversation")).toBeLessThan(source.indexOf("<LeadTimeline"));
  });
});
