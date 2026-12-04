import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  conversasComMencao,
  desmarcarConversaMencionada,
  inscreverNaListaDeMencoes,
  limparMencoesDaLista,
  marcarConversaMencionada,
} from "./mencao-na-lista";

beforeEach(() => {
  limparMencoesDaLista();
});

describe("marca de menção na lista de conversas", () => {
  it("a conversa da nota mencionada fica marcada", () => {
    marcarConversaMencionada("conv-1");
    expect(conversasComMencao().has("conv-1")).toBe(true);
    expect(conversasComMencao().has("conv-2")).toBe(false);
  });

  it("marcar duas vezes não duplica nem troca o snapshot", () => {
    marcarConversaMencionada("conv-1");
    const before = conversasComMencao();
    marcarConversaMencionada("conv-1");
    expect(conversasComMencao()).toBe(before);
    expect([...conversasComMencao()]).toEqual(["conv-1"]);
  });

  it("abrir a conversa desmarca só ela", () => {
    marcarConversaMencionada("conv-1");
    marcarConversaMencionada("conv-2");
    desmarcarConversaMencionada("conv-1");
    expect(conversasComMencao().has("conv-1")).toBe(false);
    expect(conversasComMencao().has("conv-2")).toBe(true);
  });

  it("desmarcar o que não estava marcado não avisa ninguém", () => {
    const listener = vi.fn();
    inscreverNaListaDeMencoes(listener);
    desmarcarConversaMencionada("conv-1");
    expect(listener).not.toHaveBeenCalled();
  });

  it("quem está na tela é avisado a cada mudança, e o cancelamento corta o aviso", () => {
    const listener = vi.fn();
    const cancel = inscreverNaListaDeMencoes(listener);
    marcarConversaMencionada("conv-1");
    desmarcarConversaMencionada("conv-1");
    expect(listener).toHaveBeenCalledTimes(2);
    cancel();
    marcarConversaMencionada("conv-2");
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("limpar devolve a lista vazia (troca de organização/pessoa)", () => {
    marcarConversaMencionada("conv-1");
    limparMencoesDaLista();
    expect([...conversasComMencao()]).toEqual([]);
  });
});
