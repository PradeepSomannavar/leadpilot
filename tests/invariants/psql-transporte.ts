import { execFileSync } from "node:child_process";

const container = process.env.TEST_DB_CONTAINER;
const psqlLocal = process.env.TEST_DB_PSQL;

if (!container && !psqlLocal) {
  throw new Error(
    "nem TEST_DB_CONTAINER nem TEST_DB_PSQL definidos — rode via `pnpm test:db` (scripts/test-db.sh), " +
      "ou aponte TEST_DB_PSQL para um binário psql e TEST_DB_CONN para um Postgres 17 com o baseline aplicado",
  );
}

const ARGS_PSQL = ["-v", "ON_ERROR_STOP=1", "-tA", "-f", "-"] as const;

/** Roda um script SQL em UMA sessão psql; devolve o stdout (tuples-only). */
export function sql(script: string): string {
  const bin = psqlLocal ?? "docker";
  const args = psqlLocal
    ? [process.env.TEST_DB_CONN ?? "postgres://postgres@localhost/postgres", ...ARGS_PSQL]
    : ["exec", "-i", container as string, "psql", "-U", "postgres", "-d", "postgres", ...ARGS_PSQL];

  return execFileSync(bin, args, { input: script, encoding: "utf8" }).trim();
}

export function motivoDoErro(err: unknown): string {
  const base = err instanceof Error ? err.message : String(err);
  const stderr = (err as { stderr?: unknown }).stderr;
  return `${base}${typeof stderr === "string" ? stderr : ""}`;
}
