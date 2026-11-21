import { describe, expect, it } from "vitest";

import { ancoraAoFecharPainel } from "@/lib/agenda/ancora-depois-de-marcar";

/** `startOfDay` de mentira, e é de propósito: a regra não pode depender de fuso. */
const inicioDoDia = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

describe("para onde a grade vai quando o painel de marcação fecha", () => {
  it("⛔ leva até o dia do compromisso recém-marcado", () => {
    const destino = ancoraAoFecharPainel("2026-09-24T11:30:00.000Z", inicioDoDia);
    expect(destino).not.toBeNull();
    expect(destino?.getDate()).toBe(24);
    expect(destino?.getMonth()).toBe(8); // setembro
  });

  it("⛔ NÃO mexe na grade de quem só abriu e desistiu", () => {
    expect(ancoraAoFecharPainel(null, inicioDoDia)).toBeNull();
    expect(ancoraAoFecharPainel(undefined, inicioDoDia)).toBeNull();
    expect(ancoraAoFecharPainel("", inicioDoDia)).toBeNull();
  });

  it("data ilegível não teleporta para lugar nenhum", () => {
    // Não mexer é sempre recuperável; ancorar em `Invalid Date` deixa a grade
    // em branco sem uma linha de explicação.
    expect(ancoraAoFecharPainel("nao é data", inicioDoDia)).toBeNull();
  });

  it("devolve o DIA, com a hora zerada — a âncora é o dia da visão", () => {
    // Mandar o instante exato funciona por acidente na visão de semana e escolhe
    // a hora errada na de dia. É a mesma razão escrita no `onVerNaAgenda`.
    const destino = ancoraAoFecharPainel("2026-09-24T23:45:00.000Z", inicioDoDia);
    expect(destino?.getHours()).toBe(0);
    expect(destino?.getMinutes()).toBe(0);
  });

  it("CONTROLE: usa a função de data que recebe, não uma de dentro", () => {
    const marcador = new Date(1999, 0, 1);
    expect(ancoraAoFecharPainel("2026-09-24T11:30:00.000Z", () => marcador)).toBe(marcador);
  });
});
