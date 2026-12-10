import { readFileSync } from "node:fs";

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { ConversationSlot } from "@/components/kanban/ConversationSlot";
import type { Lead } from "@/lib/types/leads";

const conversation = (over: Partial<NonNullable<Lead["conversa"]>> = {}) =>
  ({
    id: "conv-1",
    preview: "Quiero saber el precio",
    last_message_at: new Date().toISOString(),
    unread: 0,
    ...over,
  }) as NonNullable<Lead["conversa"]>;

describe("shows the last message", () => {
  it("paint the preview — without it, the shortcut is a gamble", () => {
    render(<ConversationSlot conversa={conversation()} />);
    expect(screen.getByText("Quiero saber el precio")).toBeInTheDocument();
  });

  it("points to inbox IN THIS conversation", () => {
    render(<ConversationSlot conversa={conversation()} />);
    expect(screen.getByRole("link")).toHaveAttribute("href", "/app/inbox?id=conv-1");
  });

  it("shows the NUMBER of unreads, not a dot", () => {


    render(<ConversationSlot conversa={conversation({ unread: 12 })} />);
    expect(screen.getByLabelText("12 unread")).toHaveTextContent("12");
  });

  it("without unread does not paint counter", () => {
    render(<ConversationSlot conversa={conversation({ unread: 0 })} />);
    expect(screen.queryByLabelText(/unread/)).not.toBeInTheDocument();
  });

  it("existing but empty conversation says this instead of blank line", () => {
    render(<ConversationSlot conversa={conversation({ preview: null })} />);
    expect(screen.getByText("conversation with no messages")).toBeInTheDocument();
    expect(screen.getByRole("link")).toBeInTheDocument();
  });
});

describe("disappears when there is no conversation", () => {
  it("lead without conversation AND without contact renders NOTHING", () => {


    const { container } = render(<ConversationSlot conversa={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("undefined conversation (not yet loaded) also does not render", () => {
    const { container } = render(<ConversationSlot conversa={undefined} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("the gesture does not collide with the card", () => {
  it("the click DOES NOT go up to the card — otherwise it would open the dossier together", () => {
    const inCard = vi.fn();
    render(
      <div onClick={inCard}>
        <ConversationSlot conversa={conversation()} />
      </div>,
    );
    fireEvent.click(screen.getByRole("link"));
    expect(inCard).not.toHaveBeenCalled();
  });

  it("the pointerdown doesn't go up either — the card is draggable", () => {
    const inCard = vi.fn();
    render(
      <div onPointerDown={inCard}>
        <ConversationSlot conversa={conversation()} />
      </div>,
    );
    fireEvent.pointerDown(screen.getByRole("link"));
    expect(inCard).not.toHaveBeenCalled();
  });
});

describe("the link that disappears without noise", () => {
  it("the frame route attaches the conversation — without it the slot never has anything to show", () => {
    const source = readFileSync("app/api/v1/pipelines/[id]/board/route.ts", "utf8");
    expect(source, "falta withConversas").toMatch(/withConversas|withConversations/);
    expect(source, "withConversas não foi chamada").toMatch(
      /(?:leadsComConversa|dealsWithConversation)\s*=\s*await (?:withConversas|withConversations)/,
    );
    expect(
      source,
      "o resultado de withConversas não alimenta withMarcadoresDoContato (cadeia: withConversas → withMarcadoresDoContato → resposta)",
    ).toMatch(/(?:withMarcadoresDoContato|withContactMarkers)\(\s*supabase,[\s\S]*?(?:leadsComConversa|dealsWithConversation)\.leads/);
    expect(
      source,
      "a resposta não sai da última etapa (cadeia: withConversas → withMarcadoresDoContato → resposta)",
    ).toMatch(/leads:\s*(?:leadsComMarcadores|dealsWithMarkers)\.leads/);
  });

  it("contact WITHOUT conversation comes out as `null`, not absent — otherwise \"Open conversation\" never appears (#1993)", () => {
    const source = readFileSync("app/api/v1/pipelines/[id]/board/route.ts", "utf8");
    const start = source.search(/async function (?:withConversas|withConversations)\b/);
    expect(start).toBeGreaterThan(-1);
    const body = source.slice(start);
    const ofFunction = body.slice(0, body.indexOf("\n}\n"));

    expect(ofFunction).toMatch(/if \(!lead\.contact_id\) return lead;/);
    expect(ofFunction, "contato sem conversa precisa virar `conversa: null`").toMatch(
      /conversa:\s*(?:conversa|conversation)\s*\?\?\s*null/,
    );
    expect(ofFunction, "espalhar condicional deixa o campo ausente (undefined)").not.toMatch(
      /\.\.\.\((?:conversa|conversation)\s*\?/,
    );
  });

  it("the most RECENT per contact — not the first one the bank returns", () => {
    const source = readFileSync("app/api/v1/pipelines/[id]/board/route.ts", "utf8");
    expect(source).toMatch(/order\("last_message_at",\s*\{\s*ascending:\s*false/);
  });

  it("o card renderiza o slot", () => {
    const source = readFileSync("components/kanban/KanbanCard.tsx", "utf8");


    expect(source).toMatch(/<ConversationSlot\s+conversa=\{lead\.conversa\}/);
    expect(source).toContain("contactId={lead.contact_id}");
    expect(source).toContain("phone={lead.contact_phone}");
  });
});
