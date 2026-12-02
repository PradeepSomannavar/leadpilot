import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { NAV_DESTINATIONS } from "@/lib/navigation/registry";

const OUT = ["design"];

function screens(root: string): string[] {
  const output: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        if (name === "node_modules" || name === ".next" || OUT.includes(name)) continue;
        walk(path);
      } else if (/\.tsx$/.test(name) && !/\.test\.tsx$/.test(name)) {
        output.push(path);
      }
    }
  };
  walk(root);
  return output;
}

const FILES = [...screens("app"), ...screens("components")];


const PROIBIDAS = /\b(pipelines?|kanban)\b/i;

function textsVisible(src: string): string[] {
  const achados: string[] = [];

  for (const m of src.matchAll(/>([^<>{}\n][^<>{}]*)</g)) {
    const t = (m[1] ?? "").trim();
    if (/^[/*]|\*\//.test(t)) continue;
    if (t.length > 2) achados.push(t);
  }

  const props = /\b(headline|subcopy|placeholder|title|label|aria-label|description|alt)\s*=\s*"([^"]+)"/g;
  for (const m of src.matchAll(props)) achados.push(m[2] ?? "");

  return achados;
}

describe("the funnel vocabulary in the interface", () => {
  it("no screen shows 'pipeline' or 'kanban' to the user", () => {
    const infratores: string[] = [];
    for (const f of FILES) {
      const src = readFileSync(f, "utf8");
      for (const t of textsVisible(src)) {
        if (PROIBIDAS.test(t)) infratores.push(`${f} → ${t.slice(0, 80)}`);
      }
    }
    expect(
      infratores,
      "palavra do sistema em texto de tela — use 'funil', 'etapa' ou 'quadro'",
    ).toEqual([]);
  });

  it("no menu items are called 'Kanban' or 'Pipelines'", () => {
    const ruins = NAV_DESTINATIONS.filter((d) => PROIBIDAS.test(d.label));
    expect(ruins.map((d) => d.label)).toEqual([]);
  });

  it("no record description uses system word", () => {


    const ruins = NAV_DESTINATIONS.filter((d) => PROIBIDAS.test(d.description));
    expect(ruins.map((d) => `${d.label}: ${d.description}`)).toEqual([]);
  });

  it("the two funnel destinations have DIFFERENT names", () => {


    const list = NAV_DESTINATIONS.find((d) => d.href === "/app/kanban");
    const stages = NAV_DESTINATIONS.find((d) => d.href === "/app/settings/tenant/pipelines");
    expect(list?.label).toBeTruthy();
    expect(stages?.label).toBeTruthy();
    expect(list?.label).not.toBe(stages?.label);
  });

  it("two items from the same group never share a label", () => {
    const byGroup = new Map<string, string[]>();
    for (const d of NAV_DESTINATIONS.filter((x) => x.sidebar)) {
      byGroup.set(d.group, [...(byGroup.get(d.group) ?? []), d.label]);
    }
    for (const [group, labels] of byGroup) {
      const dups = labels.filter((l, i) => labels.indexOf(l) !== i);
      expect(dups, `rótulo repetido no grupo ${group}`).toEqual([]);
    }
  });
});
