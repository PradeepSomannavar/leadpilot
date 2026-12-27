import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const PATH = ".github/workflows/e2e.yml";
const workflow = readFileSync(path.join(ROOT, PATH), "utf8");

const JOB_PART = (() => {
  const start = workflow.indexOf("\n  e2e-parte:\n");
  if (start < 0) return "";
  const rest = workflow.slice(start + 1);
  const end = rest.slice(1).search(/\n  [a-zA-Z0-9_-]+:\n/);
  return end < 0 ? rest : rest.slice(0, end + 1);
})();


const COMMANDS = JOB_PART
  .split("\n")
  .filter((l) => !l.trim().startsWith("#"))
  .map((l) => l.trim());


function firstIndex(pattern: RegExp): number {
  return COMMANDS.findIndex((l) => pattern.test(l));
}


function constante(name: string): number | null {
  const m = workflow.match(new RegExp(`echo "${name}=(\\d+)"`));
  return m ? Number(m[1]) : null;
}


const CEILING_MIN = (() => {
  const job = workflow.slice(workflow.indexOf("\n  e2e-parte:"));
  const m = job.match(/\n    timeout-minutes:\s*(\d+)/);
  return m ? Number(m[1]) : null;
})();


function blockDoSummary(marcador: RegExp): string {
  const rows = workflow.split("\n");
  const i = rows.findIndex((l) => marcador.test(l));
  if (i < 0) return "";
  const j = rows.findIndex((l, k) => k > i && l.includes('>> "$GITHUB_STEP_SUMMARY"'));
  return j < 0 ? "" : rows.slice(i, j + 1).join("\n");
}

describe("the e2e round warns you before breaking the 30 min ceiling", () => {
  it("the ceiling and the suite exist (vacuity guard)", () => {
    expect(CEILING_MIN, "o job `e2e-parte` perdeu o `timeout-minutes`").not.toBeNull();
    expect(firstIndex(/playwright test/), "nenhum passo roda a suíte").toBeGreaterThan(-1);
  });

  it("the clock starts at the FIRST step of the job (measures preparation, not just suite)", () => {
    const brand = firstIndex(/T0_JOB=\$\(date/);
    const checkout = firstIndex(/uses: actions\/checkout/);
    expect(brand, "ninguém marca o início do job — o aviso mediria só a suíte").toBeGreaterThan(-1);
    expect(
      brand,
      "o relógio começa DEPOIS do preparo: marcar não basta, tem de ser o primeiro passo",
    ).toBeLessThan(checkout);
  });

  it("the declared ceiling is the same as the `timeout-minutes` of the job (anti-drift ratchet)", () => {
    const ceiling = constante("TETO_SEGUNDOS");
    expect(ceiling, "o aviso não declara TETO_SEGUNDOS").not.toBeNull();
    expect(
      ceiling,
      "TETO_SEGUNDOS e `timeout-minutes` medem o mesmo relógio — divirjam e o aviso mente",
    ).toBe((CEILING_MIN ?? 0) * 60);
  });

  it("the job ceiling remains the ceiling (it has not been relaxed)", () => {
    expect(CEILING_MIN, "o teto do e2e foi afrouxado em vez de avisar antes dele").toBe(30);
  });

  it("the budget warns BEFORE the ceiling, with margin for what the clock doesn't see", () => {
    const budget = constante("ORCAMENTO_SEGUNDOS");
    const ceiling = constante("TETO_SEGUNDOS");
    const margem = constante("MARGEM_SEGUNDOS");
    expect(budget, "não há orçamento declarado: não há quando avisar").not.toBeNull();
    expect(ceiling, "não há teto declarado").not.toBeNull();
    expect(margem, "não há margem declarada").not.toBeNull();
    expect(
      budget!,
      "o orçamento não é menor que o teto — avisar no teto é avisar depois do corte",
    ).toBeLessThan(ceiling! - margem!);
  });

  it("the suite's time off deducts what the preparation has already spent", () => {

    expect(
      workflow,
      "a folga é calculada sem `T0_JOB`: o custo fixo da parte volta a ficar de fora",
    ).toMatch(/FOLGA=\$\(\(\s*TETO_SEGUNDOS - MARGEM_SEGUNDOS - \(AGORA - T0_JOB\)/);
    expect(
      workflow,
      "o custo fixo da parte não é medido a partir do início do job",
    ).toMatch(/DECORRIDO=\$\(\(\s*AGORA - T0_JOB\s*\)\)/);
  });

  it("the suite runs under a cut that occurs before the job ceiling", () => {


    const cutLocal = firstIndex(/timeout -k \d+ --signal=TERM "\$\{FOLGA\}s" pnpm exec playwright/);
    expect(
      cutLocal,
      "a suíte roda sem corte antecipado: o vermelho volta a ser 'cancelled' sem explicação",
    ).toBeGreaterThan(-1);
  });

  it("red says the name of the problem and the number measured", () => {
    const errors = COMMANDS.filter(
      (l) => l.includes("::error") && /\$PARTE|\$\{PARTE\}|matrix\.parte/.test(l),
    );
    expect(
      errors,
      "o estouro do relógio não nomeia a parte — o erro volta a ser genérico",
    ).not.toHaveLength(0);
    expect(
      errors.join("\n"),
      "o erro não carrega número medido: sem ele, 'cresceu' é adjetivo, não medida",
    ).toMatch(/\$\{?(SUITE|FOLGA|DECORRIDO)/);
  });

  it("the part that went over the budget still leaves a warning, even green", () => {
    const notices = COMMANDS.filter(
      (l) => l.includes("::warning") && /ORCAMENTO_SEGUNDOS/.test(l),
    );
    expect(
      notices,
      "nada avisa a parte que passou do orçamento mas ainda não estourou o teto",
    ).not.toHaveLength(0);
    expect(notices.join("\n"), "o aviso não diz QUAL parte passou do orçamento").toMatch(
      /\$PARTE|\$\{PARTE\}|matrix\.parte/,
    );
  });

  it("cut by clock counts red cases before blaming size", () => {
    const cut = COMMANDS.join("\n");
    expect(
      cut,
      "a saída da suíte não é guardada em arquivo — sem ela não há o que contar depois do corte",
    ).toMatch(/tee "\$SAIDA"/);
    expect(
      cut,
      "o código de saída vem do `tee`, não do Playwright: com pipe, `$?` é sempre 0",
    ).toMatch(/PIPESTATUS/);
    expect(cut, "o corte não conta os casos vermelhos do log").toMatch(/VERMELHOS=/);
    const diagnosis = COMMANDS.filter((l) => l.includes("::error") && /VERMELHO/.test(l));
    expect(
      diagnosis,
      "o corte não tem mensagem própria para 'havia vermelho antes do corte'",
    ).not.toHaveLength(0);

    const cresceu = COMMANDS.filter((l) => l.includes("a parte cresceu"));
    expect(cresceu, "sumiu a mensagem do crescimento real").not.toHaveLength(0);
    expect(
      cresceu.join("\n"),
      "'a parte cresceu' voltou a ser afirmado sem consultar o vermelho",
    ).toMatch(/[Nn]enhum caso vermelho/);
  });

  it("red count excludes failures declared as expected", () => {
    const cut = COMMANDS.join("\n");
    expect(cut, "a contagem não procura quem declara test.fail").toMatch(/test\\?\.fail/);
    expect(cut, "a contagem não filtra os specs de falha esperada").toMatch(/ESPERADAS/);
  });

  it("the summary publishes the most expensive specs of the part (the data that decides the partition)", () => {
    const block = blockDoSummary(/## E2E parte \$\{PARTE\}/);
    expect(block, "o resumo não publica o tempo por spec").toMatch(/specs mais caros/);
    expect(
      block,
      "o resumo não lê a saída guardada da suíte — sem ela não há tempo por spec",
    ).toMatch(/SAIDA_DA_SUITE/);
  });

  it("the job summary publishes the party clocks (the number stays where someone reads it)", () => {


    const block = blockDoSummary(/## E2E parte \$\{PARTE\}/);
    expect(block, "o resumo do job não publica o relógio da parte").not.toBe("");
    expect(block, "o resumo não traz o relógio da suíte").toMatch(/\$\{SUITE\}/);
    expect(block, "o resumo não traz o custo fixo da parte").toMatch(/\$\{FIXO\}/);
    expect(block, "o resumo não traz o relógio total da parte").toMatch(/\$\{TOTAL\}/);
    expect(block, "o resumo não traz o teto contra o qual o total é lido").toMatch(
      /TETO_SEGUNDOS/,
    );
  });
});
