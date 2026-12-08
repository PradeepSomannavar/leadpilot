import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  conversationsWithMentions,
  unmarkMentionedConversation,
  subscribeToMentionList,
  clearMentionsFromList,
  markMentionedConversation,
} from "./mencao-na-lista";

beforeEach(() => {
  clearMentionsFromList();
});

describe("marca de menção na lista de conversas", () => {
  it("a conversa da nota mencionada fica marcada", () => {
    markMentionedConversation("conv-1");
    expect(conversationsWithMentions().has("conv-1")).toBe(true);
    expect(conversationsWithMentions().has("conv-2")).toBe(false);
  });

  it("marcar duas vezes não duplica nem troca o snapshot", () => {
    markMentionedConversation("conv-1");
    const before = conversationsWithMentions();
    markMentionedConversation("conv-1");
    expect(conversationsWithMentions()).toBe(before);
    expect([...conversationsWithMentions()]).toEqual(["conv-1"]);
  });

  it("abrir a conversa desmarca só ela", () => {
    markMentionedConversation("conv-1");
    markMentionedConversation("conv-2");
    unmarkMentionedConversation("conv-1");
    expect(conversationsWithMentions().has("conv-1")).toBe(false);
    expect(conversationsWithMentions().has("conv-2")).toBe(true);
  });

  it("desmarcar o que não estava marcado não avisa ninguém", () => {
    const listener = vi.fn();
    subscribeToMentionList(listener);
    unmarkMentionedConversation("conv-1");
    expect(listener).not.toHaveBeenCalled();
  });

  it("quem está na tela é avisado a cada mudança, e o cancelamento corta o aviso", () => {
    const listener = vi.fn();
    const cancel = subscribeToMentionList(listener);
    markMentionedConversation("conv-1");
    unmarkMentionedConversation("conv-1");
    expect(listener).toHaveBeenCalledTimes(2);
    cancel();
    markMentionedConversation("conv-2");
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("limpar devolve a lista vazia (troca de organização/pessoa)", () => {
    markMentionedConversation("conv-1");
    clearMentionsFromList();
    expect([...conversationsWithMentions()]).toEqual([]);
  });
});
