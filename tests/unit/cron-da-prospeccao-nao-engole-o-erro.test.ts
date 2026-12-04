import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../..");
const ROUTE = path.join(ROOT, "app/api/v1/cron/prospecting/route.ts");
const WORKER = path.join(ROOT, "lib/prospecting/worker.ts");

describe("the cron route", () => {
  const source = fs.readFileSync(ROUTE, "utf8");

  it("does not have `catch` without parameter", () => {

    expect(
      /\}\s*catch\s*\{/.test(source),
      "voltou o `catch` sem parâmetro: o objeto do erro é descartado, não existe em variável",
    ).toBe(false);
  });

  it("connect the error to a variable and send it to the log", () => {
    expect(source).toMatch(/catch\s*\(\s*err\s*\)/);
    expect(source).toMatch(/logger\.error\("\[prospecting\.cron\]/);

    expect(source).toMatch(/requestId/);
  });

  it("the log message is the CAUSE, not a fixed phrase", () => {
    const block = source.slice(source.indexOf("catch (err)"));
    expect(block).toMatch(/err instanceof Error \? err\.message/);
  });
});

describe("o worker", () => {
  const source = fs.readFileSync(WORKER, "utf8");

  it("does not write a constant in place of the cause", () => {

    expect(
      source.includes('error: "prospecting_tick_failed"'),
      "o log da rodada voltou a gravar uma constante em vez da mensagem do erro",
    ).toBe(false);
  });

  it("the round log carries the captured error message", () => {
    const i = source.indexOf('logger.error("[prospecting] rodada falhou"');
    expect(i, "o log da rodada sumiu").toBeGreaterThan(-1);
    const block = source.slice(i, source.indexOf("});", i) + 3);
    expect(block).toMatch(/error instanceof Error \? error\.message/);

    expect(block).toMatch(/organization_id:/);
  });
});
