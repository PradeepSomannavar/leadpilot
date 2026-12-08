import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { GRADES } from "@/lib/branding/rampa";

const ROOT = process.cwd();
const CSS = fs.readFileSync(path.join(ROOT, "app/globals.css"), "utf8");

function blockOf(selector: string): Map<string, string> {
  const rows = CSS.split("\n");
  const start = rows.findIndex((l) => l.trim() === `${selector} {`);
  if (start === -1) throw new Error(`não achei o bloco \`${selector} {\` no globals.css`);
  const decls = new Map<string, string>();
  for (let i = start + 1; i < rows.length; i += 1) {
    const row = (rows[i] ?? "").trim();
    if (row === "}") return decls;
    if (!row.startsWith("--")) continue;
    const cut = row.indexOf(":");
    decls.set(row.slice(0, cut).trim(), row.slice(cut + 1).replace(/;$/, "").trim());
  }
  throw new Error(`o bloco \`${selector}\` não fecha`);
}

const RAMP = new Set(GRADES.map((g) => `--color-accent-${g}`));

describe("clear theme scalable into subtree", () => {
  it("exists — `:root` only matches <html>", () => {
    const light = blockOf('[data-theme="light"]');
    expect(light.size).toBeGreaterThan(0);
  });

  it("mirrors EXACTLY what the dark theme overwrites, minus the ramp", () => {
    const light = blockOf('[data-theme="light"]');
    const dark = blockOf('[data-theme="dark"]');
    const expected = [...dark.keys()].filter((k) => !RAMP.has(k)).sort();
    expect([...light.keys()].sort()).toEqual(expected);
    for (const k of light.keys()) expect(RAMP.has(k), k).toBe(false);
  });

  it("each mirrored value is the same as `:root`", () => {
    const root = blockOf(":root");
    const light = blockOf('[data-theme="light"]');


    expect(light.size).toBeGreaterThan(0);
    for (const [prop, value] of light) {
      expect(root.get(prop), `${prop} divergiu entre :root e [data-theme="light"]`).toBe(value);
    }
  });

  it("the `:root` selector remains alone, without a list", () => {
    expect(CSS).toMatch(/\n:root \{/);
    expect(CSS).not.toMatch(/\n:root\s*,/);
  });

  it("`color-scheme` follows the scope", () => {


    expect(CSS).toMatch(/\[data-theme="light"\]\s*\{\s*color-scheme:\s*light;/);
  });
});

describe("focus indicator in high contrast mode", () => {
  it("there is a forced-colors rider that returns the outline", () => {
    const block = /@media \(forced-colors: active\) \{[\s\S]*?\n {2}\}/.exec(CSS)?.[0] ?? "";
    expect(block).toContain(":focus-visible");
    expect(block).toMatch(/outline:\s*2px solid Highlight\s*!important/);
    expect(block).toMatch(/outline-offset:\s*2px\s*!important/);
  });

  it("uses system color, not palette color", () => {
    const block = /@media \(forced-colors: active\) \{[\s\S]*?\n {2}\}/.exec(CSS)?.[0] ?? "";
    expect(block).not.toContain("var(--");
  });
});
