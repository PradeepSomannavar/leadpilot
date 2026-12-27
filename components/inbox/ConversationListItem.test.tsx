import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ConversationListItem } from "./ConversationListItem";
import { exampleConversation } from "./__fixtures__/conversation";

describe("ConversationListItem — group tag", () => {
  it("A group conversation has the group tag", () => {
    render(
      <ConversationListItem
        conversation={{ ...exampleConversation.conversation, is_group: true }}
        {...exampleConversation.props}
      />,
    );
    expect(screen.getByText("Group")).toBeInTheDocument();
  });

  it("An individual conversation does not", () => {
    render(
      <ConversationListItem
        conversation={{ ...exampleConversation.conversation, is_group: false }}
        {...exampleConversation.props}
      />,
    );
    expect(screen.queryByText("Group")).toBeNull();
  });
});

describe("ConversationListItem — attendant dot", () => {
  it("The avatar dot states who is in control", () => {
    render(
      <ConversationListItem
        conversation={{
          ...exampleConversation.conversation,
          assigned_to_user_id: "user-1",
          assigned_to_user_name: "Ana",
          assignee_kind: "user",
        }}
        {...exampleConversation.props}
      />,
    );
    const dot = screen.getByRole("img", { name: "In progress" });
    expect(dot).toHaveAttribute("title", "In progress");
  });

  it("Closed conversation: the dot says closed", () => {
    render(
      <ConversationListItem
        conversation={{ ...exampleConversation.conversation, status: "closed" }}
        {...exampleConversation.props}
      />,
    );
    expect(screen.getByRole("img", { name: "Closed" })).toHaveAttribute("title", "Closed");
  });

  it("Closed conversation WITH an owner: the dot says closed, never in service", () => {
    render(
      <ConversationListItem
        conversation={{
          ...exampleConversation.conversation,
          status: "closed",
          assigned_to_user_id: "user-1",
          assigned_to_user_name: "Ana",
          assignee_kind: "user",
        }}
        {...exampleConversation.props}
      />,
    );
    expect(screen.getByRole("img", { name: "Closed" })).toHaveAttribute("title", "Closed");
    expect(screen.queryByRole("img", { name: "In progress" })).toBeNull();
  });
});

describe("ConversationListItem — batch selection", () => {
  it("Without selection enabled, no checkbox exists", () => {
    render(
      <ConversationListItem
        conversation={exampleConversation.conversation}
        {...exampleConversation.props}
      />,
    );
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("With selection enabled, the checkbox toggles the ID and does NOT open the conversation", () => {
    const onSelect = vi.fn();
    const toggle = vi.fn();
    render(
      <ConversationListItem
        conversation={exampleConversation.conversation}
        {...exampleConversation.props}
        onSelect={onSelect}
        onAlternarSelecao={toggle}
      />,
    );
    const box = screen.getByRole("checkbox");
    expect(box).toHaveAttribute("aria-checked", "false");
    fireEvent.click(box);
    expect(toggle).toHaveBeenCalledWith(exampleConversation.conversation.id);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("Selected row: the checkbox appears checked", () => {
    render(
      <ConversationListItem
        conversation={exampleConversation.conversation}
        {...exampleConversation.props}
        selecionado
        onAlternarSelecao={() => {}}
      />,
    );
    expect(screen.getByRole("checkbox")).toHaveAttribute("aria-checked", "true");
  });

  it("A selected row uses the theme-aware background, not a fixed brand shade", () => {
    render(
      <ConversationListItem
        conversation={exampleConversation.conversation}
        {...exampleConversation.props}
        selecionado
        onAlternarSelecao={() => {}}
      />,
    );
    const row = screen.getByRole("checkbox").parentElement!;
    expect(row.className).toContain("bg-accent-soft");
    expect(row.className).not.toContain("bg-accent-50");
  });
});

describe("ConversationListItem — overflowing tags (#3649)", () => {
  it("The +N title states which tags did not fit", () => {
    const base = exampleConversation.conversation;
    render(
      <ConversationListItem
        conversation={{ ...base, contacts: { ...base.contacts!, tags: ["vip", "quente", "retorno", "boleto"] } }}
        {...exampleConversation.props}
      />,
    );
    expect(screen.getByText("+2")).toHaveAttribute("title", "retorno, boleto");
  });
});
