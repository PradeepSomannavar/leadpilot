import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const SCRIPTS = [
  ...readdirSync(join(ROOT, "tests", "shell"))
    .filter((f) => f.endsWith(".sh"))
    .map((f) => join("tests", "shell", f)),
  join("hostgator-setup-kit", "test-validators.sh"),
];


function code(path: string): Array<[number, string]> {
  return readFileSync(join(ROOT, path), "utf-8")
    .split("\n")
    .map((row, i): [number, string] => [i + 1, row])
    .filter(([, row]) => !/^\s*#/.test(row));
}


const WRITE_OF_IDENTITY = /\bgit\b(?:\s+-C\s+("[^"]*"|\S+))?\s+config\s+(?:--local\s+)?user\./;

const WRITES_IN_GIT = /\bgit\b(?:\s+-C\s+("[^"]*"|\S+))?\s+(?:init|clone|commit)\b/;
const ZERO_ENVIRONMENT = /^\s*unset \$\(git rev-parse --local-env-vars\)\s*$/;

describe("shell tests do not leak to the repository of those who run it", () => {
  it("scan reaches scripts (aliveness control)", () => {


    expect(SCRIPTS.length).toBeGreaterThanOrEqual(10);
    expect(SCRIPTS.filter((s) => code(s).some(([, l]) => WRITES_IN_GIT.test(l))).length)
      .toBeGreaterThanOrEqual(5);
  });

  it("no `git config user.*` that resolves repository", () => {
    const achados = SCRIPTS.flatMap((s) =>
      code(s)
        .filter(([, l]) => WRITE_OF_IDENTITY.test(l))
        .map(([n, l]) => `${s}:${n}: ${l.trim()}`),
    );
    expect(achados).toEqual([]);
  });

  it("every script you write in git resets the legacy local environment", () => {
    const withoutLock = SCRIPTS.filter((s) => {
      const rows = code(s);
      return (
        rows.some(([, l]) => WRITES_IN_GIT.test(l)) &&
        !rows.some(([, l]) => ZERO_ENVIRONMENT.test(l))
      );
    });
    expect(withoutLock).toEqual([]);
  });
});
