import { readdirSync, readFileSync } from "node:fs";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const DIR_E2E = path.join(RAIZ, "tests/e2e");
const SEED = "scripts/seed-e2e-numero-conectado.ts";

const DISPENSADAS: Record<string, string> = {};

function dependeDeAutomacaoExecutar(fonte: string): boolean {
  // Cria ou dispara automação, e afirma sobre o DESFECHO dela.
  const mexeComAutomacao =
    /automation-rules|Nova automação|Nova regra|New automation|New rule|aba-atividade|ActivityTab/.test(fonte) ||
    /event-log-drain/.test(fonte);
  const afirmaSobreODesfecho =
    /getByText\("(Sucesso|Falhou|Parcial|Aguardando envio|Success|Failed|Partial|Waiting to send)"\)/.test(fonte) ||
    /automation_rule_runs|status.*Sucesso na aba/.test(fonte);
  return mexeComAutomacao && afirmaSobreODesfecho;
}

function specsDeAutomacao(): string[] {
  return readdirSync(DIR_E2E)
    .filter((f) => f.endsWith(".spec.ts"))
    .filter((f) => dependeDeAutomacaoExecutar(readFileSync(path.join(DIR_E2E, f), "utf8")));
}

describe("spec que depende de envio não herda a hora de parede", () => {
  it("a varredura ENCONTRA specs — uma lista vazia passaria por vacuidade", () => {
    expect(specsDeAutomacao().length).toBeGreaterThanOrEqual(2);
  });

  it("o módulo que declara a janela existe e abre 0h-24h, domingo incluído", () => {
    const fonte = readFileSync(path.join(RAIZ, SEED), "utf8");
    expect(fonte).toContain("export async function garantirJanelaSempreAberta");
    expect(fonte).toMatch(/window_start_hour:\s*0/);
    expect(fonte).toMatch(/window_end_hour:\s*24/);
    // Domingo é avaliado ANTES da faixa horária: sem isto o buraco volta um dia
    // por semana, e volta o dia inteiro.
    expect(fonte).toMatch(/allow_sunday:\s*true/);
  });

  it("a janela é aberta para TODAS as sessões da org, não só para a deste seed", () => {
    const fonte = readFileSync(path.join(RAIZ, SEED), "utf8");
    const corpo = fonte.slice(fonte.indexOf("garantirJanelaSempreAberta"));
    expect(corpo).toContain('.from("channel_sessions")');
    expect(corpo).toMatch(/\.eq\("organization_id", orgId\)/);
  });

  it("toda spec que depende de automação executar roda o seed que declara a janela", () => {
    const faltando: string[] = [];
    for (const spec of specsDeAutomacao()) {
      if (spec in DISPENSADAS) continue;
      const fonte = readFileSync(path.join(DIR_E2E, spec), "utf8");
      if (!fonte.includes(SEED)) faltando.push(spec);
    }

    expect(
      faltando,
      `estas specs dependem de uma automação executar e não rodam \`${SEED}\`, ` +
        "que é quem declara a janela de envio do rig. Sem ele, elas passam de dia e " +
        "reprovam a partir das 22h — em qualquer branch, inclusive na main. " +
        "Rode o seed no `beforeAll`, ou declare a dispensa em DISPENSADAS, com o motivo.",
    ).toEqual([]);
  });
});
