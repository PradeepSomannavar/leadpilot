import { execFileSync } from "node:child_process";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");
const TSX_CLI = join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");

function requireInTsx(module: string): { ok: boolean; erro: string } {
  const script = `try{require(${JSON.stringify(module)});console.log("OK")}catch(e){console.log("ERRO:"+String(e&&e.message).split("\\n")[0])}`;
  try {
    const output = execFileSync(process.execPath, [TSX_CLI, "--eval", script], {
      cwd: ROOT,
      encoding: "utf8",
      timeout: 60_000,
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { ok: output.includes("OK"), erro: output.trim() };
  } catch (e) {
    const bruto =
      typeof e === "object" && e !== null && "stdout" in e
        ? String((e as { stdout?: unknown }).stdout ?? "")
        : "";
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, erro: `${bruto} ${msg}`.trim().slice(0, 400) };
  }
}

describe("@react-pdf/renderer resolve sob tsx (CommonJS)", () => {
  it("import without ERR_PACKAGE_PATH_NOT_EXPORTED", { timeout: 60_000 }, () => {
    const r = requireInTsx("@react-pdf/renderer");
    expect(
      r.ok,
      `@react-pdf/renderer não importou sob tsx — provável regressão do patch ` +
        `de @react-pdf/hyphenate (a condição "require" do exports map em ` +
        `patches/@react-pdf__hyphenate.patch). Isto derruba carregarDeps() do ` +
        `drain loop do worker E a exportação de dados LGPD. Saída: ${r.erro}`,
    ).toBe(true);
  });
});
