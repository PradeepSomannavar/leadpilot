import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export function baselineCheckValues(constraint: string): string[] {
  const path = resolve(process.cwd(), "supabase/baseline.sql");
  const sql = readFileSync(path, "utf8");

  const definitions = sql
    .split("\n")
    .filter((row) =>
      row.includes(`CONSTRAINT "${constraint}" CHECK`) || row.includes(`CONSTRAINT ${constraint} CHECK`),
    );

  if (definitions.length !== 1) {
    throw new Error(
      `esperava 1 definição de ${constraint} em ${path}, achei ${definitions.length}`,
    );
  }

  const values = [...definitions[0]!.matchAll(/'([A-Za-z_]+)'::(?:"text"|text\b)/g)].map(
    (m) => m[1]!,
  );

  if (values.length < 2) {
    throw new Error(
      `não consegui ler os valores de ${constraint} no baseline: ${definitions[0]}`,
    );
  }

  return values;
}
