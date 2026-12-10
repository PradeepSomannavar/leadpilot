import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ConversationListItem } from "./ConversationListItem";
import { exampleConversation } from "./__fixtures__/conversation";

describe("ConversationListItem — mention badge", () => {
  it("A marked conversation shows the badge and full wording in title", () => {
    render(
      <ConversationListItem
        conversation={exampleConversation.conversation}
        {...exampleConversation.props}
        mencionado
      />,
    );
    const badge = screen.getByTestId("selo-mencionado");
    expect(badge).toHaveTextContent("Mentioned");
    expect(badge).toHaveAttribute("title", "You were mentioned");
  });

  it("An unmarked conversation shows no badge", () => {
    render(
      <ConversationListItem
        conversation={exampleConversation.conversation}
        {...exampleConversation.props}
      />,
    );
    expect(screen.queryByTestId("selo-mencionado")).toBeNull();
  });
});
