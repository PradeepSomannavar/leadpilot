import { describe, expect, it } from "vitest";

import { PACOTE_PADRAO_DO_ONBOARDING } from "@/lib/ai/agents/capacidades-padrao";
import { TOOL_CATALOG } from "@/lib/mcp/tools/catalogo";
import {
  TETO_TOOLS_POR_AGENTE,
  capacidadesAutomaticasDoPacote,
  capacidadesCriticasDoPacote,
  ligarPacote,
  vagasExigidasPeloPacote,
} from "@/lib/mcp/tools/selecao-por-pacote";

const CATALOGO = TOOL_CATALOG.map((t) => ({
  name: t.name,
  risco: t.risco,
  pacotes: t.pacotes,
}));

/** Pacotes que realmente têm crítica — os únicos onde a reserva muda algo. */
const COM_CRITICA = [...new Set(CATALOGO.flatMap((c) => c.pacotes as string[]))].filter(
  (p) => capacidadesCriticasDoPacote(CATALOGO as never, p as never).length > 0,
);

describe("ligar pacote reserva a vaga das próprias críticas", () => {
  it("existem pacotes com crítica (guarda de vacuidade)", () => {
    // Sem isto, um catálogo que perdesse o conceito de `critico` faria os casos
    // abaixo passarem por ausência de dado — verde sobre nada.
    expect(COM_CRITICA.length).toBeGreaterThan(0);
  });

  it.each(COM_CRITICA)("%s: a conta inclui as críticas, não só as automáticas", (pacote) => {
    const auto = capacidadesAutomaticasDoPacote(CATALOGO as never, pacote as never);
    const crit = capacidadesCriticasDoPacote(CATALOGO as never, pacote as never);

    const soAutomaticas = ligarPacote([], CATALOGO as never, pacote as never).length;
    const exigido = vagasExigidasPeloPacote([], CATALOGO as never, pacote as never);

    expect(soAutomaticas).toBe(auto.length);
    expect(
      exigido,
      "sem as críticas na conta, o pacote cabe 'por pouco' e a crítica dele nasce com o checkbox morto",
    ).toBe(auto.length + crit.length);
  });

  it("o que já está ligado entra na conta", () => {
    const pacote = COM_CRITICA[0]!;
    const fora = CATALOGO.find((c) => !(c.pacotes as string[]).includes(pacote))!;
    const semNada = vagasExigidasPeloPacote([], CATALOGO as never, pacote as never);
    const comUma = vagasExigidasPeloPacote([fora.name], CATALOGO as never, pacote as never);
    expect(comUma).toBe(semNada + 1);
  });

  it("capacidade do pacote já ligada não é contada duas vezes", () => {
    const pacote = COM_CRITICA[0]!;
    const jaLigada = capacidadesAutomaticasDoPacote(CATALOGO as never, pacote as never)[0]!;
    expect(vagasExigidasPeloPacote([jaLigada], CATALOGO as never, pacote as never)).toBe(
      vagasExigidasPeloPacote([], CATALOGO as never, pacote as never),
    );
  });

  it("a partir do agente que nasce hoje, ALGUM outro pacote ainda cabe", () => {
    const doOnboarding = ligarPacote([], CATALOGO as never, PACOTE_PADRAO_DO_ONBOARDING as never);
    // Controle do instrumento: default vazio faria toda conta abaixo dar zero e
    // o caso ficaria verde por não medir nada.
    expect(doOnboarding.length, "o agente novo não nasce com capacidade nenhuma").toBeGreaterThan(5);

    const outros = [...new Set(CATALOGO.flatMap((c) => c.pacotes as string[]))].filter(
      (p) => p !== PACOTE_PADRAO_DO_ONBOARDING,
    );
    const exigencias = outros.map((p) => ({
      pacote: p,
      vagas: vagasExigidasPeloPacote(doOnboarding, CATALOGO as never, p as never),
    }));
    const cabem = exigencias.filter((e) => e.vagas <= TETO_TOOLS_POR_AGENTE);

    expect(
      cabem.map((e) => e.pacote),
      `nenhuma jornada nova cabe depois do agente nascer: ` +
        exigencias.map((e) => `${e.pacote} exige ${e.vagas}`).join(", ") +
        `, contra o teto de ${TETO_TOOLS_POR_AGENTE}. O dono liga o primeiro pacote e o ` +
        "produto passa a recusar todos os outros — foi o beco do defeito D3 da v1.7.0. " +
        "Ou o teto sobe, ou o catálogo encolhe: não é caso para afrouxar a asserção.",
    ).not.toEqual([]);
  });

  it("nenhum pacote sozinho estoura o teto (senão a reserva o tornaria inatingível)", () => {
    for (const pacote of COM_CRITICA) {
      expect(
        vagasExigidasPeloPacote([], CATALOGO as never, pacote as never),
        `o pacote ${pacote} sozinho já não cabe em ${TETO_TOOLS_POR_AGENTE} — reservar não resolve, o teto é que precisa de decisão`,
      ).toBeLessThanOrEqual(TETO_TOOLS_POR_AGENTE);
    }
  });
});
