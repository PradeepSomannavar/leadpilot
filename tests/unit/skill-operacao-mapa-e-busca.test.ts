import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const SKILL = join(ROOT, ".agents/skills/deskcomm-operations");
const SEARCH = join(SKILL, "scripts/buscar.sh");
const CHECK = join(SKILL, "scripts/conferir-mapa.sh");
const CATALOG = readFileSync(join(ROOT, "lib/navigation/catalogo.ts"), "utf8");

const hasBash = ((): boolean => {
  try {
    execFileSync("bash", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

function wheel(script: string, args: string[], root: string): { saida: string; rc: number } {
  try {
    const output = execFileSync("bash", [script, ...args], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, DESKCOMM_REPO: root },
    });
    return { saida: output, rc: 0 };
  } catch (error: unknown) {
    const status = (error as { status?: unknown }).status;
    const stdout = (error as { stdout?: unknown }).stdout;
    expect(typeof status, "bash saiu sem código").toBe("number");
    return { saida: typeof stdout === "string" ? stdout : "", rc: status as number };
  }
}


function rootFalse(citadas: string[], names: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), "mapa-"));
  mkdirSync(join(dir, "lib/navigation"), { recursive: true });
  mkdirSync(join(dir, ".agents/skills/deskcomm-operations/references"), { recursive: true });
  const screens = [
    { href: "/app/inbox", label: "Inbox" },
    { href: "/app/radar", label: "Radar" },
    { href: "/app/agenda", label: "Calendar" },
  ];
  const catalog =
    "export const NAV_CATALOG = [\n" +
    screens.map((t) => `  {\n    href: "${t.href}",\n    label: "${t.label}",\n    group: "atendimento",\n  },`).join("\n") +
    "\n];\n";
  writeFileSync(join(dir, "lib/navigation/catalogo.ts"), catalog);
  const map =
    "# Mapa\n\n" +
    citadas
      .map((h) => `| ${names[h] ?? screens.find((x) => x.href === h)?.label ?? "Tela"} | Caminho \`${h}\` |\n`)
      .join("") +
    "\n";
  writeFileSync(join(dir, ".agents/skills/deskcomm-operations/references/mapa-da-interface.md"), map);
  return dir;
}

describe("skill-operacao — Buscar.sh --menu counts the catalog screens", () => {
  it.skipIf(!hasBash)("total matches NAV_CATALOG entries (4 spaces, no hubs)", () => {
    const expected = CATALOG.split("\n").filter((l) => l.startsWith('    href: "/app')).length;
    expect(expected).toBeGreaterThan(0);
    const { saida: output, rc } = wheel(SEARCH, ["--menu"], ROOT);
    expect(rc).toBe(0);
    expect(output).toContain(`total: ${expected} telas`);
  });
});

describe("skill-operacao — confer-mapa.sh warns of the missing screen", () => {
  it.skipIf(!hasBash)("map with 2 of 3: warns the third by label and href, leaves with 0", () => {
    const dir = rootFalse(["/app/inbox", "/app/radar"]);
    const { saida: output, rc } = wheel(CHECK, [], dir);
    expect(rc).toBe(0);
    expect(output).toContain("Calendar (/app/agenda)");
    expect(output).not.toContain("Radar (/app/radar)");
    expect(output).toContain("1 fora do mapa");
  });

  it.skipIf(!hasBash)("with --strict the same fault comes out with 1", () => {
    const dir = rootFalse(["/app/inbox", "/app/radar"]);
    const { rc } = wheel(CHECK, ["--estrito"], dir);
    expect(rc).toBe(1);
  });

  it.skipIf(!hasBash)("screen renamed in the menu and not on the map: warns you of the new name, exits with 0", () => {
    const dir = rootFalse(["/app/inbox", "/app/radar", "/app/agenda"], { "/app/radar": "Painel antigo" });
    const { saida: output, rc } = wheel(CHECK, [], dir);
    expect(rc).toBe(0);
    expect(output).toContain("renomeada");
    expect(output).toContain("Radar (/app/radar)");
    expect(output).not.toContain("Inbox (/app/inbox)");
  });

  it.skipIf(!hasBash)("full map: exits with 0 and prints the coverage line", () => {
    const dir = rootFalse(["/app/inbox", "/app/radar", "/app/agenda"]);
    const { saida: output, rc } = wheel(CHECK, [], dir);
    expect(rc).toBe(0);
    expect(output).toContain("cobre as 3 telas do menu");
    expect(output).not.toContain("fora do mapa");
  });
});
