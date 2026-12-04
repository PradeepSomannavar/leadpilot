import { describe, expect, it } from "vitest";

import { arquivosDeCodigo, caminhoRelativo } from "./helpers/varrer-codigo";
import { readFileSync } from "node:fs";

const SERVER = "lib/mcp/server.ts";

function sourceDo(path: string): string {
  const target = arquivosDeCodigo(["lib/mcp"]).find((a) => caminhoRelativo(a) === path);
  if (!target) throw new Error(`não achei ${path} — a varredura mudou de forma`);
  return readFileSync(target, "utf8");
}

const SOURCE = sourceDo(SERVER);

describe("MCP ceiling is charged before the effect", () => {
  it("sees the file it scans — a scan that doesn’t find anything, it didn’t look", () => {
    expect(SOURCE).toContain("createMcpServer");
    expect(SOURCE).toContain("tool.handler(");
  });

  it("S7 — verifyTetoMcp comes BEFORE tool.handler", () => {
    const ceiling = SOURCE.indexOf("verificarTetoMcp(");
    const handler = SOURCE.indexOf("tool.handler(");

    expect(ceiling, "verificarTetoMcp não é chamado em server.ts").toBeGreaterThan(-1);
    expect(ceiling).toBeLessThan(handler);
  });

  it("the ceiling is charged before also scope and paper", () => {
    const ceiling = SOURCE.indexOf("verificarTetoMcp(");
    expect(ceiling).toBeLessThan(SOURCE.indexOf("ensureScope("));
    expect(ceiling).toBeLessThan(SOURCE.indexOf("ensureRole("));
  });

  it("the refusal goes through the catch that audits — the ceiling is charged WITHIN the try", () => {
    const tryValue = SOURCE.indexOf("try {");
    const ceiling = SOURCE.indexOf("verificarTetoMcp(");
    const catchValue = SOURCE.indexOf("} catch (err)");

    expect(tryValue).toBeGreaterThan(-1);
    expect(ceiling).toBeGreaterThan(tryValue);
    expect(ceiling).toBeLessThan(catchValue);

    expect(SOURCE.slice(catchValue)).toContain("auditMcpToolCall");
  });
});
