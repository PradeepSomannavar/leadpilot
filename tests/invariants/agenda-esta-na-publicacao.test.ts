import { execFileSync } from "node:child_process";

import { describe, expect, it } from "vitest";

const container = process.env.TEST_DB_CONTAINER;
if (!container) throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db`");
const containerName: string = container;

function publicadas(): string[] {
  return execFileSync(
    "docker",
    ["exec", "-i", containerName, "psql", "-U", "postgres", "-d", "postgres", "-tA", "-c",
      "select tablename from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' order by 1"],
    { encoding: "utf8" },
  ).trim().split("\n").map((s) => s.trim()).filter(Boolean);
}

describe("a agenda na publicação de realtime", () => {
  it("a sonda enxerga a publicação (guarda de vacuidade)", () => {
    // Publicação inexistente devolveria lista vazia, e as duas asserções abaixo
    // passariam medindo o vácuo — uma delas por acidente.
    expect(publicadas().length).toBeGreaterThan(5);
  });

  it("calendar_appointments PUBLICA — marcar e cancelar é mudança de estado", () => {
    expect(publicadas()).toContain("calendar_appointments");
  });

  it("calendar_external_events NÃO publica — espelho em lote seria pulso que mente", () => {
    expect(publicadas()).not.toContain("calendar_external_events");
  });

  it("calendar_connections NÃO publica — guarda token e não tem consumidor", () => {
    expect(publicadas()).not.toContain("calendar_connections");
  });
});
