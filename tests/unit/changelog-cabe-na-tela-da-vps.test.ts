import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { prCandidates, measure } from "@/lib/release/fits-in-screen";

const ROOT = process.cwd();
const RAW = fs.readFileSync(path.join(ROOT, "CHANGELOG.md"), "utf8");
const AGENT_SH = fs.readFileSync(path.join(ROOT, "hostgator-setup-kit", "agent.sh"), "utf8");

const CANDIDATAS = prCandidates(RAW);

describe("the CHANGELOG of the new version fits with what the VPS receives", () => {
  it("there is something to measure — the file has at least one candidate section", () => {
    expect(CANDIDATAS.length, "nenhuma seção candidata: o parser desta medição quebrou").toBeGreaterThan(0);
  });

  it.each(CANDIDATAS)("$name ends before agent cutoff", (candidate) => {
    const m = measure(candidate, AGENT_SH);
    expect(
      m.fim,
      `A seção termina no byte ${m.fim}, além do corte de ${m.teto} bytes que o agent.sh aplica ` +
        `sobre o arquivo TAGUEADO. O dono da VPS receberia o texto cortado no meio. ${m.conserto}`,
    ).toBeLessThanOrEqual(m.teto);
  });

  it.each(CANDIDATAS)("$name arrives in the app in its entirety, the way the agent issues it", (candidate) => {
    const m = measure(candidate, AGENT_SH);


    if (m.completa === null) return;

    expect(
      m.completa,
      `Quem está na versão de baixo recebe o texto cortado ANTES do cabeçalho da própria versão: ` +
        `a tela troca o histórico por "este histórico pode não alcançar a sua versão". ${m.conserto}`,
    ).toBe(true);
  });

  it.each(CANDIDATAS)("$name manual action warning survives cut", (candidate) => {
    const m = measure(candidate, AGENT_SH);

    if (m.avisoSobrevive === null) return;

    expect(
      m.avisoSobrevive,
      `A seção tem "⚠️ Requer atenção", mas o bloco fica FORA dos ${m.teto} bytes que chegam à ` +
        `VPS — o aviso não apareceria para quem vai atualizar. ${m.conserto} Ou mova o bloco ` +
        `para logo depois do parágrafo de abertura.`,
    ).toBe(true);
  });
});
