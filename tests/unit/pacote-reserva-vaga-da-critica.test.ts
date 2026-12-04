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

const CATALOG = TOOL_CATALOG.map((t) => ({
  name: t.name,
  risco: t.risco,
  pacotes: t.pacotes,
}));


const WITH_CRITICAL = [...new Set(CATALOG.flatMap((c) => c.pacotes as string[]))].filter(
  (p) => capacidadesCriticasDoPacote(CATALOG as never, p as never).length > 0,
);

describe("call package reserve the place of your own reviews", () => {
  it("there are packages with criticism (vacuity guard)", () => {


    expect(WITH_CRITICAL.length).toBeGreaterThan(0);
  });

  it.each(WITH_CRITICAL)("%s: the account includes criticism, not just automatic criticism", (packageValue) => {
    const auto = capacidadesAutomaticasDoPacote(CATALOG as never, packageValue as never);
    const crit = capacidadesCriticasDoPacote(CATALOG as never, packageValue as never);

    const onlyAutomatic = ligarPacote([], CATALOG as never, packageValue as never).length;
    const required = vagasExigidasPeloPacote([], CATALOG as never, packageValue as never);

    expect(onlyAutomatic).toBe(auto.length);
    expect(
      required,
      "sem as críticas na conta, o pacote cabe 'por pouco' e a crítica dele nasce com o checkbox morto",
    ).toBe(auto.length + crit.length);
  });

  it("what is already connected goes into the account", () => {
    const packageValue = WITH_CRITICAL[0]!;
    const out = CATALOG.find((c) => !(c.pacotes as string[]).includes(packageValue))!;
    const withoutNothing = vagasExigidasPeloPacote([], CATALOG as never, packageValue as never);
    const withOne = vagasExigidasPeloPacote([out.name], CATALOG as never, packageValue as never);
    expect(withOne).toBe(withoutNothing + 1);
  });

  it("Pack capacity already connected is not counted twice", () => {
    const packageValue = WITH_CRITICAL[0]!;
    const alreadyEnabled = capacidadesAutomaticasDoPacote(CATALOG as never, packageValue as never)[0]!;
    expect(vagasExigidasPeloPacote([alreadyEnabled], CATALOG as never, packageValue as never)).toBe(
      vagasExigidasPeloPacote([], CATALOG as never, packageValue as never),
    );
  });

  it("from the agent born today, SOME other package still fits", () => {
    const doOnboarding = ligarPacote([], CATALOG as never, PACOTE_PADRAO_DO_ONBOARDING as never);


    expect(doOnboarding.length, "o agente novo não nasce com capacidade nenhuma").toBeGreaterThan(5);

    const other = [...new Set(CATALOG.flatMap((c) => c.pacotes as string[]))].filter(
      (p) => p !== PACOTE_PADRAO_DO_ONBOARDING,
    );
    const exigencias = other.map((p) => ({
      pacote: p,
      vagas: vagasExigidasPeloPacote(doOnboarding, CATALOG as never, p as never),
    }));
    const fit = exigencias.filter((e) => e.vagas <= TETO_TOOLS_POR_AGENTE);

    expect(
      fit.map((e) => e.pacote),
      `nenhuma jornada nova cabe depois do agente nascer: ` +
        exigencias.map((e) => `${e.pacote} exige ${e.vagas}`).join(", ") +
        `, contra o teto de ${TETO_TOOLS_POR_AGENTE}. O dono liga o primeiro pacote e o ` +
        "produto passa a recusar todos os outros — foi o beco do defeito D3 da v1.7.0. " +
        "Ou o teto sobe, ou o catálogo encolhe: não é caso para afrouxar a asserção.",
    ).not.toEqual([]);
  });

  it("no package alone breaks the ceiling (otherwise the reservation would make it unattainable)", () => {
    for (const packageValue of WITH_CRITICAL) {
      expect(
        vagasExigidasPeloPacote([], CATALOG as never, packageValue as never),
        `o pacote ${packageValue} sozinho já não cabe em ${TETO_TOOLS_POR_AGENTE} — reservar não resolve, o teto é que precisa de decisão`,
      ).toBeLessThanOrEqual(TETO_TOOLS_POR_AGENTE);
    }
  });
});
