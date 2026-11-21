import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ConversationListItem } from "./ConversationListItem";
import { conversaDeExemplo } from "./__fixtures__/conversa";

describe("ConversationListItem — selo de menção", () => {
  it("conversa marcada mostra o selo e a frase inteira no title", () => {
    render(
      <ConversationListItem
        conversation={conversaDeExemplo.conversation}
        {...conversaDeExemplo.props}
        mencionado
      />,
    );
    const selo = screen.getByTestId("selo-mencionado");
    expect(selo).toHaveTextContent("Mentioned");
    expect(selo).toHaveAttribute("title", "You were mentioned");
  });

  it("conversa sem marca não mostra selo nenhum", () => {
    render(
      <ConversationListItem
        conversation={conversaDeExemplo.conversation}
        {...conversaDeExemplo.props}
      />,
    );
    expect(screen.queryByTestId("selo-mencionado")).toBeNull();
  });
});
