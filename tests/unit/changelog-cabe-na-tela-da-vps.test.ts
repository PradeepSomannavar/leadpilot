import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { candidatasDoPr, medir } from "@/lib/release/cabe-na-tela";

const RAIZ = process.cwd();
const RAW = fs.readFileSync(path.join(RAIZ, "CHANGELOG.md"), "utf8");
const AGENT_SH = fs.readFileSync(path.join(RAIZ, "hostgator-setup-kit", "agent.sh"), "utf8");

const CANDIDATAS = candidatasDoPr(RAW);

describe("o CHANGELOG da versão nova cabe no que a VPS recebe", () => {
  it("há o que medir — o arquivo tem ao menos uma seção candidata", () => {
    expect(CANDIDATAS.length, "nenhuma seção candidata: o parser desta medição quebrou").toBeGreaterThan(0);
  });

  it.each(CANDIDATAS)("$nome termina antes do corte do agente", (candidata) => {
    const m = medir(candidata, AGENT_SH);
    expect(
      m.fim,
      `A seção termina no byte ${m.fim}, além do corte de ${m.teto} bytes que o agent.sh aplica ` +
        `sobre o arquivo TAGUEADO. O dono da VPS receberia o texto cortado no meio. ${m.conserto}`,
    ).toBeLessThanOrEqual(m.teto);
  });

  it.each(CANDIDATAS)("$nome chega inteira ao app, do jeito que o agente a emite", (candidata) => {
    const m = medir(candidata, AGENT_SH);
    // Sem uma versão abaixo não há "instalada" a simular — é o primeiro corte
    // do repositório, e aí não existe ninguém para receber texto truncado.
    if (m.completa === null) return;

    expect(
      m.completa,
      `Quem está na versão de baixo recebe o texto cortado ANTES do cabeçalho da própria versão: ` +
        `a tela troca o histórico por "este histórico pode não alcançar a sua versão". ${m.conserto}`,
    ).toBe(true);
  });

  it.each(CANDIDATAS)("o aviso de ação manual de $nome sobrevive ao corte", (candidata) => {
    const m = medir(candidata, AGENT_SH);
    // Só cobra o que existe: versão sem ação manual não precisa do bloco.
    if (m.avisoSobrevive === null) return;

    expect(
      m.avisoSobrevive,
      `A seção tem "⚠️ Requer atenção", mas o bloco fica FORA dos ${m.teto} bytes que chegam à ` +
        `VPS — o aviso não apareceria para quem vai atualizar. ${m.conserto} Ou mova o bloco ` +
        `para logo depois do parágrafo de abertura.`,
    ).toBe(true);
  });
});
