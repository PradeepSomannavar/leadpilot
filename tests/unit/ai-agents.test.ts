import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const ROOT = resolve(__dirname, "../..");
const FOLDER = join(ROOT, "app/app/ai/agents");
const PHRASE_IN_ENGLISH = /(t|translate)\("[^"]*agents?[ ".,]/i;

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
    expect(files.map((a) => relative(FOLDER, a))).toEqual(
      expect.arrayContaining(["_components/AgentRowMenu.tsx", "[id]/_components/AgentForm.tsx"]),
    );
  });

  it('no t("…agent…") left in the folder', () => {
    const sobras = files.flatMap((file) =>
      readFileSync(file, "utf-8")
        .split("\n")
        .flatMap((row, i) =>
          PHRASE_IN_ENGLISH.test(row) ? [`${relative(ROOT, file)}:${i + 1}: ${row.trim()}`] : [],
        ),
    );
    expect(sobras).toEqual([]);
  });
});
