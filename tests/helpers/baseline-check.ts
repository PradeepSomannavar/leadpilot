import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export function valoresDoCheckNoBaseline(constraint: string): string[] {
  const caminho = resolve(process.cwd(), "supabase/baseline.sql");
  const sql = readFileSync(caminho, "utf8");

  const definicoes = sql
    .split("\n")
    .filter((linha) => linha.includes(`CONSTRAINT "${constraint}" CHECK`));

  if (definicoes.length !== 1) {
    throw new Error(
      `esperava 1 definição de ${constraint} em ${caminho}, achei ${definicoes.length}`,
    );
  }

  const valores = [...definicoes[0]!.matchAll(/'([A-Za-z_]+)'::"text"/g)].map(
    (m) => m[1]!,
  );

  if (valores.length < 2) {
    throw new Error(
      `não consegui ler os valores de ${constraint} no baseline: ${definicoes[0]}`,
    );
  }

  return valores;
}
