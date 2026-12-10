import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const PUBLISH = path.join(ROOT, "app/api/v1/ai/followup-flows/[id]/publish/route.ts");
const SELECTOR = path.join(ROOT, "app/app/ai/followups/[id]/_components/TriggerConfigControl.tsx");

function kindsWithEngine(): string[] {
  const source = readFileSync(PUBLISH, "utf8");
  const m = /const KINDS_COM_MOTOR = new Set\(\[([^\]]*)\]\)/.exec(source);
  if (m === null) return [];
  return [...m[1]!.matchAll(/"([a-z_]+)"/g)].map((x) => x[1]!);
}

function kindsOffered(): string[] {
  const source = readFileSync(SELECTOR, "utf8");
  return [...source.matchAll(/<SelectItem value="([a-z_]+)">/g)].map((x) => x[1]!);
}

describe("trigger selector and publish speak from the same list", () => {
  it("the parser is alive — positive control before any conclusions", () => {
    expect(kindsWithEngine().length, "não achei KINDS_COM_MOTOR no publish").toBeGreaterThan(0);
    expect(kindsOffered().length, "não achei nenhum <SelectItem> no seletor").toBeGreaterThan(0);
  });

  it("⭐ no offered triggers are declined by publish (decorative control)", () => {
    const engine = new Set(kindsWithEngine());
    const decorativos = kindsOffered().filter((k) => !engine.has(k));
    expect(
      decorativos,
      "a tela oferece gatilho que o publish recusa — a pessoa escolhe, salva, e leva 'não está disponível'",
    ).toEqual([]);
  });

  it("⭐ no motorized trigger is hidden from the screen (orphan capability)", () => {
    const offered = new Set(kindsOffered());
    const hidden = kindsWithEngine().filter((k) => !offered.has(k));
    expect(
      hidden,
      "existe motor de enrollment que nenhuma tela alcança — só se chega nele pela API",
    ).toEqual([]);
  });
});
