import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();


function filesWithInsertDirect(): string[] {
  const all = execFileSync("git", ["ls-files", "app", "lib", "workers", "hooks", "components"], {
    cwd: ROOT,
    encoding: "utf8",
  })
    .split("\n")
    .filter((f) => /\.tsx?$/.test(f));

  return all.filter((f) => {
    const source = readFileSync(join(ROOT, f), "utf8");
    return /\.from\(\s*["'`]event_log["'`]\s*\)[\s\S]{0,200}?\.insert\(/.test(source);
  });
}

describe("hand engraved event declares the owner himself", () => {
  it("there is at least one direct insertion in event_log — otherwise this fence doesn't measure anything", () => {


    expect(filesWithInsertDirect().length).toBeGreaterThan(0);
  });

  it("every direct insert in event_log informs entity_kind", () => {
    const missing: string[] = [];

    for (const file of filesWithInsertDirect()) {
      const source = readFileSync(join(ROOT, file), "utf8");
      const inserts = source.matchAll(
        /\.from\(\s*["'`]event_log["'`]\s*\)[\s\S]{0,200}?\.insert\(\s*(\{[\s\S]*?\n\s*\})\s*\)/g,
      );
      for (const find of inserts) {
        const body = find[1]!;
        if (!/\bentity_kind\s*:/.test(body)) {
          const row = source.slice(0, find.index).split("\n").length;
          missing.push(`${file}:${row}`);
        }
      }
    }

    expect(
      missing,
      "`event_log.entity_kind` é NOT NULL sem default: o insert viola a constraint e o evento " +
        "nunca é gravado. Como o insert costuma ser `void` + `.then()`, o erro morre num " +
        "console.error e o sistema parece estar registrando.",
    ).toEqual([]);
  });
});
