import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const ENTRY = /^(page|layout|template|default|not-found|route)\.tsx?$/;
const DIRETIVA_CUSTOMER = /^\s*(\/\/[^\n]*\n\s*)*["']use client["']/;

function isCustomer(file: string): boolean {
  return DIRETIVA_CUSTOMER.test(readFileSync(file, "utf8").slice(0, 400));
}

function resolve(origin: string, especificador: string): string | null {
  let base: string;
  if (especificador.startsWith("@/")) base = path.join(ROOT, especificador.slice(2));
  else if (especificador.startsWith(".")) base = path.resolve(path.dirname(origin), especificador);
  else return null;
  for (const ext of ["", ".tsx", ".ts", "/index.tsx", "/index.ts"]) {
    const c = base + ext;
    if (existsSync(c) && statSync(c).isFile()) return c;
  }
  return null;
}


function valuesOfCustomer(origin: string, source: string): string[] {
  const achados: string[] = [];
  for (const m of source.matchAll(/import\s+\{([^}]*)\}\s+from\s+"([^"]+)"/g)) {
    const target = resolve(origin, m[2]!);
    if (!target || !isCustomer(target)) continue;
    for (const bruto of m[1]!.split(",")) {
      const name = bruto.trim().split(/\s+as\s+/)[0]!;
      if (!name || name.startsWith("type ") || /^[A-Z][a-z0-9]/.test(name)) continue;
      achados.push(`${name} ← ${path.relative(ROOT, target).replaceAll("\\", "/")}`);
    }
  }
  return achados;
}

function entries(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return entries(p);
    return ENTRY.test(e.name) ? [p] : [];
  });
}

describe("App Router server file does not import \"use client\" module value", () => {
  it("no server page/layout/route imports constant, function or client module hook", () => {
    const all = entries(path.join(ROOT, "app"));
    expect(all.length).toBeGreaterThan(100);
    const violations = all
      .filter((p) => !isCustomer(p))
      .flatMap((p) => valuesOfCustomer(p, readFileSync(p, "utf8")).map((v) => `${path.relative(ROOT, p)}: ${v}`));
    expect(violations).toEqual([]);
  });

  it("control: the form that broke /admin/cobranca is accused; component and type pass", () => {
    const origin = path.join(ROOT, "app/admin/(protected)/cobranca/page.tsx");
    expect(valuesOfCustomer(origin, 'import { BILLING_TABS, BillingTabs, type BillingTab } from "./_tabs";')).toEqual([
      "BILLING_TABS ← app/admin/(protected)/cobranca/_tabs.tsx",
    ]);
    expect(valuesOfCustomer(origin, 'import { BillingTabs } from "./_tabs";')).toEqual([]);
  });
});
