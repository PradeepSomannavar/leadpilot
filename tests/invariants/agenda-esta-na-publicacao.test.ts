import { execFileSync } from "node:child_process";

import { describe, expect, it } from "vitest";

const container = process.env.TEST_DB_CONTAINER;
if (!container) throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db`");
const containerName: string = container;

function published(): string[] {
  return execFileSync(
    "docker",
    ["exec", "-i", containerName, "psql", "-U", "postgres", "-d", "postgres", "-tA", "-c",
      "select tablename from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' order by 1"],
    { encoding: "utf8" },
  ).trim().split("\n").map((s) => s.trim()).filter(Boolean);
}

describe("the agenda in realtime publishing", () => {
  it("the probe sees the publication (vacuity guard)", () => {


    expect(published().length).toBeGreaterThan(5);
  });

  it("calendar_appointments PUBLISH — marking and canceling is a change of status", () => {
    expect(published()).toContain("calendar_appointments");
  });

  it("calendar_external_events DOES NOT publish — batch mirror would be pulse that lies", () => {
    expect(published()).not.toContain("calendar_external_events");
  });

  it("calendar_connections does NOT publish — stores token and has no consumer", () => {
    expect(published()).not.toContain("calendar_connections");
  });
});
