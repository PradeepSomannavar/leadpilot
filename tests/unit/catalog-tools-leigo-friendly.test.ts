import { describe, expect, it } from "vitest";

import { TOOL_CATALOG } from "@/lib/mcp/tools/catalog";
import { PACKAGES, RISKS, type ToolBundle } from "@/lib/mcp/tools/packages";

const JARGAO_PROHIBITED = [
  "mcp",
  "api",
  "endpoint",
  "payload",
  "uuid",
  "schema",
  "query",
  "webhook",
  "enrollment",
  "pointer",
  "handoff",
  "pipeline",
  "stage",
  "lead",
  "tag",
  "backend",
  "json",
  "crud",
];

const PACKAGES_VALID = new Set<string>(PACKAGES.map((p) => p.id));
const RISKS_VALID = new Set<string>(RISKS.map((r) => r.id));

function contemJargao(text: string): string[] {
  const bottom = text.toLowerCase();
  return JARGAO_PROHIBITED.filter((term) =>
    new RegExp(`\\b${term}s?\\b`, "i").test(bottom),
  );
}

describe("tools catalog — language of those who configure", () => {
  it("has at least one tool (vacuity guard)", () => {


    expect(TOOL_CATALOG.length).toBeGreaterThan(0);
  });

  it.each(TOOL_CATALOG.map((t) => [t.name, t] as const))(
    "%s has a label in Portuguese",
    (name, tool) => {
      expect(tool.rotulo.trim()).not.toBe("");
      expect(tool.rotulo.length).toBeLessThanOrEqual(60);

      expect(tool.rotulo).not.toContain("_");
      expect(tool.rotulo.toLowerCase()).not.toContain(tool.name.toLowerCase());
      expect(contemJargao(tool.rotulo)).toEqual([]);

      expect(tool.rotulo[0]).toBe(tool.rotulo[0]?.toUpperCase());
    },
  );

  it.each(TOOL_CATALOG.map((t) => [t.name, t] as const))(
    "%s explains the effect, not the code",
    (name, tool) => {
      expect(tool.explicacao.trim().length).toBeGreaterThanOrEqual(40);
      expect(tool.explicacao.trim().endsWith(".")).toBe(true);
      expect(tool.explicacao).not.toContain("_");
      expect(contemJargao(tool.explicacao)).toEqual([]);
    },
  );

  it.each(TOOL_CATALOG.map((t) => [t.name, t] as const))(
    "%s declares what it touches, the risk and at least one package",
    (name, tool) => {
      expect(tool.oQueToca.trim()).not.toBe("");
      expect(contemJargao(tool.oQueToca)).toEqual([]);
      expect(RISKS_VALID.has(tool.risco)).toBe(true);
      expect(tool.pacotes.length).toBeGreaterThanOrEqual(1);
      for (const p of tool.pacotes) {
        expect(PACKAGES_VALID.has(p)).toBe(true);
      }
    },
  );

  it("the announced risk to humans matches the technical category", () => {
    const mentiras: string[] = [];
    for (const tool of TOOL_CATALOG) {
      if (tool.category === "read" && tool.risco !== "seguro") {
        mentiras.push(`${tool.name}: so le, mas anuncia risco "${tool.risco}"`);
      }
      if (tool.category === "write" && tool.risco === "seguro") {
        mentiras.push(`${tool.name}: escreve, mas anuncia "so consulta"`);
      }
    }
    expect(mentiras).toEqual([]);
  });

  it("no two domains declare the same name", () => {
    const seen = new Set<string>();
    const duplicates: string[] = [];
    for (const tool of TOOL_CATALOG) {
      if (seen.has(tool.name)) duplicates.push(tool.name);
      seen.add(tool.name);
    }
    expect(duplicates).toEqual([]);
  });

  it("no two labels are the same (humans cannot distinguish)", () => {
    const seen = new Map<string, string>();
    const colisoes: string[] = [];
    for (const tool of TOOL_CATALOG) {
      const key = tool.rotulo.toLowerCase();
      const previous = seen.get(key);
      if (previous) colisoes.push(`"${tool.rotulo}": ${previous} e ${tool.name}`);
      else seen.set(key, tool.name);
    }
    expect(colisoes).toEqual([]);
  });

  const PACKAGES_EMPTY_KNOWN: ReadonlyArray<ToolBundle> = [];

  it("every package offered on the screen has at least one capacity within", () => {
    const usados = new Set<ToolBundle>(TOOL_CATALOG.flatMap((t) => [...t.pacotes]));
    const empty = PACKAGES.filter((p) => !usados.has(p.id)).map((p) => p.id);
    expect(empty).toEqual([...PACKAGES_EMPTY_KNOWN]);
  });

  it("Declared debt does not hide package already completed", () => {


    const usados = new Set<ToolBundle>(TOOL_CATALOG.flatMap((t) => [...t.pacotes]));
    const alreadyFilled = PACKAGES_EMPTY_KNOWN.filter((p) => usados.has(p));
    expect(alreadyFilled).toEqual([]);
  });
});
