import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const script = readFileSync(path.join(ROOT, "scripts/test-update-with-data.sh"), "utf8");
const row = script.split("\n").find((text) => text.startsWith("prelude=$("));
if (row === undefined) throw new Error("a extração do prelude não foi encontrada");


function extractPrelude(): string {
  return execFileSync(
    "bash",
    ["-c", "set -euo pipefail\nROOT=$1\n" + row + "\nprintf '%s' \"$prelude\"", "_", ROOT],
    { encoding: "utf8" },
  );
}

describe("the update only extracts the prelude, even with later SQL receipts", () => {
  it("extraction preserves extensions and the three real bootstrap families", () => {
    const prelude = extractPrelude();
    expect(prelude).toContain("create extension");
    expect(prelude).toContain("create schema if not exists auth");
    for (const family of ["functions", "tables", "sequences"]) {
      expect(prelude).toMatch(new RegExp("alter default privileges .* on " + family + " "));
    }
  });

  it("subsequent capture/removal blocks do not enter as a prelude", () => {
    const source = readFileSync(path.join(ROOT, "scripts/test-db.sh"), "utf8");
    expect(source).toContain("create table test_db.acl_do_bootstrap");
    expect(source).toContain("set sondas_removidas_antes_do_baseline");
    const prelude = extractPrelude();
    expect(prelude).not.toContain("test_db.acl_do_bootstrap");
    expect(prelude).not.toContain("sondas_removidas_antes_do_baseline");
    expect(prelude).not.toContain("psql_install <<");
    expect(prelude.split("\n")).not.toContain("SQL");
  });
});
