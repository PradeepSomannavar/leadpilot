import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { RUN_STALE_AFTER_MS } from "@/lib/system/update-run";

import { SQL_ERRORS } from "./database-errors";

const ROOT = path.resolve(__dirname, "../..");
const folder = path.join(ROOT, "supabase/migrations");
const RAISES = /message\s*=\s*'(extension_[a-z_]+)'/g;
const migrations = readdirSync(folder)
  .filter((name) => name.endsWith(".sql"))
  .map((nameLocal) => readFileSync(path.join(folder, nameLocal), "utf8"))
  .filter((content) => new RegExp(RAISES.source).test(content));
if (migrations.length === 0) throw new Error("Nenhuma migration de extensões encontrada");
const migration = migrations.join("\n");

describe("extension function codes", () => {
  it("every database-raised code has service text and status", () => {
    const raised = [...migration.matchAll(/message\s*=\s*'(extension_[a-z_]+)'/g)].map(
      (found) => found[1] as string,
    );

    expect(raised.length).toBeGreaterThan(40);
    const missing = [...new Set(raised)].filter((code) => !(code in SQL_ERRORS));
    expect(missing).toEqual([]);
  });

  it("mapping contains no codes unused by database functions", () => {
    const raisedLocal = new Set(
      [...migration.matchAll(/message\s*=\s*'(extension_[a-z_]+)'/g)].map((foundLocal) => foundLocal[1]),
    );
    const orphans = Object.keys(SQL_ERRORS).filter((codeLocal) => !raisedLocal.has(codeLocal));
    expect(orphans).toEqual([]);
  });

  it("in-progress database system-update rule matches the app", () => {
    const functionValue = migration.match(
      /function public\.fn_extensions_core_update_in_progress\(\)[\s\S]*?\$\$([\s\S]*?)\$\$/,
    );
    const minutes = functionValue?.[1]?.match(/interval '(\d+) minutes'/)?.[1];
    expect(minutes).toBeDefined();
    expect(Number(minutes) * 60 * 1000).toBe(RUN_STALE_AFTER_MS);
  });
});
