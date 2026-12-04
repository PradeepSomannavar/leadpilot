import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { arquivosDeCodigo } from "./helpers/varrer-codigo";

const ROOT = join(__dirname, "..", "..");
const BASELINE = readFileSync(join(ROOT, "supabase", "baseline.sql"), "utf8");


function fksBetween(origin: string, destination: string): string[] {
  const start = BASELINE.indexOf(`create table if not exists public.${origin} (`);
  if (start < 0) return [];
  const body = BASELINE.slice(start, BASELINE.indexOf("\n);", start));
  const inline = [...body.matchAll(new RegExp(`(\\w+) uuid[^,]*references public\\.${destination}\\(`, "g"))];
  const alters = [
    ...BASELINE.matchAll(
      new RegExp(
        `alter table public\\.${origin}[\\s\\S]*?add column if not exists (\\w+) uuid references public\\.${destination}\\(`,
        "g",
      ),
    ),
  ];
  return [...inline, ...alters].map((m) => m[1]!);
}

const WITHOUT_HINT = /extension_artifacts(?:!(?:inner|left))?\s*\(/;

describe("PostgREST embed for table with multiple FKs", () => {
  const fks = fksBetween("extension_installations", "extension_artifacts");

  it("control: the baseline has MORE THAN ONE FK for the artifact (otherwise this ratchet is a vacuum)", () => {
    expect(fks).toEqual(expect.arrayContaining(["artifact_id", "previous_artifact_id"]));
    expect(fks.length).toBeGreaterThan(1);
  });

  it("⭐ no file embeds extension_artifacts without saying which FK", () => {
    const culpados: string[] = [];
    for (const file of arquivosDeCodigo(["lib", "app", "components", "workers", "hooks"])) {
      const text = readFileSync(file, "utf8");
      if (!text.includes("extension_artifacts")) continue;
      for (const [i, row] of text.split("\n").entries()) {
        if (WITHOUT_HINT.test(row)) {
          culpados.push(`${file.replace(ROOT + "/", "")}:${i + 1}`);
        }
      }
    }
    expect(culpados).toEqual([]);
  });
});
