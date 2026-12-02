import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { sql } from "./psql-transporte";

const ROOT = process.cwd();
const PRELUDE = readFileSync(join(ROOT, "scripts", "selfhost-prelude.sql"), "utf8");
const BASELINE = readFileSync(join(ROOT, "supabase", "baseline.sql"), "utf8");

const DATABASE = "inv_selfhost_prelude";
const END = "SELFHOST-BASELINE-APLICADO";

afterAll(() => {
  sql(`drop database if exists ${DATABASE} with (force);`);
});

describe("prelude do self-host", () => {
  it("prelude + baseline apply with ON_ERROR_STOP in an empty Postgres", () => {
    sql(`drop database if exists ${DATABASE} with (force);\ncreate database ${DATABASE};`);


    const output = sql(
      [
        `\\c ${DATABASE}`,
        "set client_min_messages = warning;",
        "\\o /dev/null",
        PRELUDE,
        BASELINE,
        "\\o",
        `select '${END}';`,
      ].join("\n"),
    );
    expect(
      output.split("\n").at(-1),
      "o baseline não chegou ao fim depois do prelude do self-host",
    ).toBe(END);
  }, 180_000);
});
