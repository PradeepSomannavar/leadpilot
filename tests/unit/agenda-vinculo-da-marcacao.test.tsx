import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { SEM_VINCULO, useVinculoDaMarcacao } from "@/lib/agenda/vinculo-da-marcacao";

const CLIENTE = { contact: "c-da-conversa", conversation: "conv-1" };
const OUTRO = { contact: "c-escolhido-a-mao", conversation: "" };

describe("o painel de marcação e o cliente que ele mostra", () => {
  it("CONTROLE: sem rota e sem escolha, nasce vazio — é o estado neutro", () => {
    const { result } = renderHook(() => useVinculoDaMarcacao());
    expect(result.current.vinculo).toEqual(SEM_VINCULO);
  });

  it("⛔ (a) SEM contexto na rota, abrir não traz o cliente da vez anterior", () => {
    const { result } = renderHook(() => useVinculoDaMarcacao());
    // A pessoa escolheu um cliente à mão numa abertura...
    act(() => result.current.escolher(OUTRO));
    expect(result.current.vinculo).toEqual(OUTRO);
    // ...fechou sem confirmar, e abriu de novo pelo "Novo agendamento".
    act(() => result.current.reiniciar());
    expect(result.current.vinculo).toEqual(SEM_VINCULO);
  });

  it("⛔ (b) VINDO DO INBOX, o cliente sobrevive a fechar o painel e reabrir", () => {
    const { result } = renderHook(() => useVinculoDaMarcacao());
    let abriuSozinho = false;
    act(() => {
      abriuSozinho = result.current.registrarRota(CLIENTE);
    });
    expect(abriuSozinho).toBe(true);
    expect(result.current.vinculo).toEqual(CLIENTE);

    act(() => result.current.reiniciar()); // fechou
    expect(result.current.vinculo).toEqual(CLIENTE);
    act(() => result.current.reiniciar()); // reabriu
    expect(result.current.vinculo).toEqual(CLIENTE);
  });

  it("⛔ (c) o DEFEITO RELATADO: ir para a Agenda pelo menu apaga o cliente da conversa", () => {
    const { result } = renderHook(() => useVinculoDaMarcacao());
    act(() => {
      result.current.registrarRota(CLIENTE);
    });
    let abriuSozinho = true;
    act(() => {
      abriuSozinho = result.current.registrarRota(SEM_VINCULO);
    });
    // A rota sem cliente NÃO é pedido para marcar: o painel não abre sozinho.
    expect(abriuSozinho).toBe(false);
    act(() => result.current.reiniciar());
    expect(result.current.vinculo).toEqual(SEM_VINCULO);
  });

  it("a rota perder o contexto não apaga o que está sendo preenchido", () => {
    // Com o painel ABERTO, `registrarRota` sem cliente só registra: apagar o
    // campo embaixo da mão de quem digita seria trocar um defeito por outro.
    const { result } = renderHook(() => useVinculoDaMarcacao());
    act(() => result.current.escolher(OUTRO));
    act(() => {
      result.current.registrarRota(SEM_VINCULO);
    });
    expect(result.current.vinculo).toEqual(OUTRO);
  });

  it("o que a rota traz VENCE o que sobrou — chegar pelo Inbox troca o cliente", () => {
    const { result } = renderHook(() => useVinculoDaMarcacao());
    act(() => result.current.escolher(OUTRO));
    act(() => {
      result.current.registrarRota(CLIENTE);
    });
    expect(result.current.vinculo).toEqual(CLIENTE);
  });
});
