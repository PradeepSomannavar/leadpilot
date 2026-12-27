import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const ROOT = resolve(__dirname, "../..");
const FOLDER = join(ROOT, "app/app/ai/agents");
const PHRASE_IN_PORTUGUESE = /(t|translate)\("[^"]*\bagentes?\b/i;

function filesOfScreen(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((e) => {
    const path = join(folder, e.name);
    if (e.isDirectory()) return filesOfScreen(path);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [path] : [];
  });
}

describe("AI Agents: Screen Text Says Agent", () => {
  const files = filesOfScreen(FOLDER);

  it("scan reaches screen (guard against empty probe)", () => {
    expect(files.map((a) => relative(FOLDER, a).replaceAll("\\", "/"))).toEqual(
      expect.arrayContaining(["_components/AgentRowMenu.tsx", "[id]/_components/AgentForm.tsx"]),
    );
  });

  it('screen copy uses English "agent", not Portuguese "agente"', () => {
    const sobras = files.flatMap((file) =>
      readFileSync(file, "utf-8")
        .split("\n")
        .flatMap((row, i) =>
          PHRASE_IN_PORTUGUESE.test(row) ? [`${relative(ROOT, file)}:${i + 1}: ${row.trim()}`] : [],
        ),
    );
    expect(sobras).toEqual([]);
  });

  it("the language guard rejects Portuguese singular and plural copy", () => {
    expect(PHRASE_IN_PORTUGUESE.test('t("Editar agente")')).toBe(true);
    expect(PHRASE_IN_PORTUGUESE.test('translate("Agentes de IA", language)')).toBe(true);
  });

  it("the language guard accepts the English migration terminology", () => {
    expect(PHRASE_IN_PORTUGUESE.test('t("Edit agent")')).toBe(false);
    expect(PHRASE_IN_PORTUGUESE.test('translate("AI agents", language)')).toBe(false);
  });
});
