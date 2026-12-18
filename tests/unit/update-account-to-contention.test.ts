import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { databaseRoundFromRow, databaseRoundText } from "../../lib/system/update-run";

describe("what does the screen tell from the bank round", () => {
  it("it doesn't count anything when no one measured it", () => {
    expect(databaseRoundText(null)).toBeNull();
    expect(databaseRoundText(undefined)).toBeNull();
  });

  it("it closed the first time: it says it happened all at once", () => {
    const text = databaseRoundText({ disputa: false, retentativas: 0, passada: 1 });

    expect(text).not.toBeNull();
    expect(text).toContain("The database updated in one go, on the first pass, without contention with the live system.");
    expect(text).not.toContain("retentativa");
  });

  it("dispute with retry: counts the bank occupied and in which pass it closed", () => {
    const text = databaseRoundText({ disputa: true, retentativas: 1, passada: 2 });

    expect(text).toContain("The database was in contention with the live system:");
    expect(text).toContain("two passes");
    expect(text).toContain("one retry");
  });

  it("more than one retry: counts the right number of passes and reattempts", () => {
    const text = databaseRoundText({ disputa: true, retentativas: 2, passada: 3 });

    expect(text).toContain("3 passes");
    expect(text).toContain("2 retries");
  });

  it("retry WITHOUT dispute is a state that no one produces: silence, not a sentence for a case that does not exist", () => {
    expect(databaseRoundText({ disputa: false, retentativas: 1, passada: 2 })).toBeNull();
  });

  it("impossible number becomes silence, not a lie", () => {
    expect(databaseRoundText({ disputa: true, retentativas: 5, passada: 2 })).toBeNull();
    expect(databaseRoundText({ disputa: false, retentativas: -1, passada: 1 })).toBeNull();
    expect(databaseRoundText({ disputa: false, retentativas: 0, passada: 0 })).toBeNull();
    expect(databaseRoundText({ disputa: false, retentativas: 1.5, passada: 2 })).toBeNull();
  });
});

describe("reading the bank line does not invent what is missing", () => {
  it("Missing row or missing all three columns is 'not measured'", () => {
    expect(databaseRoundFromRow(null)).toBeNull();
    expect(databaseRoundFromRow(undefined)).toBeNull();
    expect(databaseRoundFromRow({})).toBeNull();
    expect(
      databaseRoundFromRow({
        database_lock_contention: true,
        database_retries: null,
        database_pass: null,
      }),
    ).toBeNull();
  });

  it("measured line becomes the state that the screen tells", () => {
    expect(
      databaseRoundFromRow({
        database_lock_contention: true,
        database_retries: 1,
        database_pass: 2,
      }),
    ).toEqual({ disputa: true, retentativas: 1, passada: 2 });
  });
});

describe("round columns exist in all three places", () => {
  const columns = ["database_lock_contention", "database_retries", "database_pass"];
  const legacyColumns = ["disputa_de_banco", "retentativas_do_banco", "passada_do_banco"];
  const root = process.cwd();

  it("versioned migration + idempotent baseline appendix + generated types", () => {
    const migrations = readdirSync(join(root, "supabase", "legacy-migrations")).filter((name) =>
      name.includes("_0276_"),
    );
    expect(migrations).toHaveLength(1);

    const [file] = migrations;
    expect(file).toBeTruthy();

    const migration = readFileSync(
      join(root, "supabase", "legacy-migrations", file ?? ""),
      "utf8",
    );
    const baseline = readFileSync(join(root, "supabase", "baseline.sql"), "utf8");
    const types = readFileSync(join(root, "lib", "database.types.ts"), "utf8");

    for (const column of legacyColumns) {
      expect(migration).toContain(column);
    }
    for (const column of columns) {
      expect(baseline).toContain(column);
      expect(types).toContain(column);
    }
  });

  it("the MANIFEST carries the round as a load, not as an option", () => {
    const manifest = readFileSync(
      join(root, "supabase", "legacy-migrations", "MANIFEST.md"),
      "utf8",
    );

    expect(manifest).toContain("0276");
    expect(manifest).toContain("disputa_de_banco");
  });
});

describe("the wire between the kit and the route speaks the SAME language", () => {
  const root = process.cwd();
  const namesOfRoute = ["database_lock_contention", "database_retries", "database_pass"];

  it("the kit prints the three keys with the route names, flat", () => {
    const common = readFileSync(join(root, "hostgator-setup-kit", "_common.sh"), "utf8");

    for (const name of namesOfRoute) expect(common).toContain(name);

    expect(common).not.toContain('{"disputa":');
  });

  it("agent.sh sends the PLAN body — no nested `rodada_do_banco`", () => {
    const agent = readFileSync(join(root, "hostgator-setup-kit", "agent.sh"), "utf8");

    expect(agent).toContain("${RODADA_DO_BANCO}");
    const bodyOfRunResult = agent.split("\n").find((l) => l.includes("run_result")) ?? "";
    expect(bodyOfRunResult).not.toContain("rodada_do_banco");
  });

  it("the route reads exactly these three names", () => {
    const route = readFileSync(
      join(root, "app", "api", "v1", "system", "agent", "route.ts"),
      "utf8",
    );

    for (const name of namesOfRoute) expect(route).toContain(`${name}:`);
  });
});
