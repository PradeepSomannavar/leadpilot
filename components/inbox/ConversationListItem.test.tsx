import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ConversationListItem } from "./ConversationListItem";
import { conversaDeExemplo } from "./__fixtures__/conversa";

describe("ConversationListItem — etiqueta de grupo", () => {
  it("conversa de grupo tem a etiqueta Grupo", () => {
    render(
      <ConversationListItem
        conversation={{ ...conversaDeExemplo.conversation, is_group: true }}
        {...conversaDeExemplo.props}
      />,
    );
    expect(screen.getByText("Group")).toBeInTheDocument();
  });

  it("conversa individual não tem", () => {
    render(
      <ConversationListItem
        conversation={{ ...conversaDeExemplo.conversation, is_group: false }}
        {...conversaDeExemplo.props}
      />,
    );
    expect(screen.queryByText("Group")).toBeNull();
  });
});

describe("ConversationListItem — bolinha de quem atende", () => {
  it("a bolinha do avatar diz em palavras quem está no comando", () => {
    render(
      <ConversationListItem
        conversation={{
          ...conversaDeExemplo.conversation,
          assigned_to_user_id: "user-1",
          assigned_to_user_name: "Ana",
          assignee_kind: "user",
        }}
        {...conversaDeExemplo.props}
      />,
    );
    const bolinha = screen.getByRole("img", { name: "In progress" });
    expect(bolinha).toHaveAttribute("title", "In progress");
  });

  it("conversa encerrada: a bolinha diz Encerrada", () => {
    render(
      <ConversationListItem
        conversation={{ ...conversaDeExemplo.conversation, status: "closed" }}
        {...conversaDeExemplo.props}
      />,
    );
    expect(screen.getByRole("img", { name: "Closed" })).toHaveAttribute("title", "Closed");
  });

  it("conversa encerrada COM dono: a bolinha diz Encerrada, nunca Em atendimento", () => {
    render(
      <ConversationListItem
        conversation={{
          ...conversaDeExemplo.conversation,
          status: "closed",
          assigned_to_user_id: "user-1",
          assigned_to_user_name: "Ana",
          assignee_kind: "user",
        }}
        {...conversaDeExemplo.props}
      />,
    );
    expect(screen.getByRole("img", { name: "Closed" })).toHaveAttribute("title", "Closed");
    expect(screen.queryByRole("img", { name: "In progress" })).toBeNull();
  });
});

describe("ConversationListItem — seleção em lote", () => {
  it("sem seleção ligada, não existe caixa nenhuma", () => {
    render(
      <ConversationListItem
        conversation={conversaDeExemplo.conversation}
        {...conversaDeExemplo.props}
      />,
    );
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("com seleção ligada, a caixa alterna o id e NÃO abre a conversa", () => {
    const onSelect = vi.fn();
    const alternar = vi.fn();
    render(
      <ConversationListItem
        conversation={conversaDeExemplo.conversation}
        {...conversaDeExemplo.props}
        onSelect={onSelect}
        onAlternarSelecao={alternar}
      />,
    );
    const caixa = screen.getByRole("checkbox");
    expect(caixa).toHaveAttribute("aria-checked", "false");
    fireEvent.click(caixa);
    expect(alternar).toHaveBeenCalledWith(conversaDeExemplo.conversation.id);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("linha marcada: a caixa aparece checada", () => {
    render(
      <ConversationListItem
        conversation={conversaDeExemplo.conversation}
        {...conversaDeExemplo.props}
        selecionado
        onAlternarSelecao={() => {}}
      />,
    );
    expect(screen.getByRole("checkbox")).toHaveAttribute("aria-checked", "true");
  });

  it("linha marcada usa o fundo que acompanha o tema, não o degrau fixo da marca", () => {
    // `bg-accent-50` tem o mesmo hex quase branco nos dois temas: no escuro o nome
    // (texto claro) sumia (prova pela tela do #2909). `bg-accent-soft` muda com o tema.
    render(
      <ConversationListItem
        conversation={conversaDeExemplo.conversation}
        {...conversaDeExemplo.props}
        selecionado
        onAlternarSelecao={() => {}}
      />,
    );
    // A caixa é filha direta do contêiner da linha, que é quem recebe o fundo.
    const linha = screen.getByRole("checkbox").parentElement!;
    expect(linha.className).toContain("bg-accent-soft");
    expect(linha.className).not.toContain("bg-accent-50");
  });
});

describe("ConversationListItem — etiquetas que não couberam (#3649)", () => {
  it("o +N diz no title quais etiquetas ficaram de fora", () => {
    const base = conversaDeExemplo.conversation;
    render(
      <ConversationListItem
        conversation={{ ...base, contacts: { ...base.contacts!, tags: ["vip", "quente", "retorno", "boleto"] } }}
        {...conversaDeExemplo.props}
      />,
    );
    expect(screen.getByText("+2")).toHaveAttribute("title", "retorno, boleto");
  });
});
