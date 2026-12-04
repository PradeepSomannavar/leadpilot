import { execFileSync } from "node:child_process";
import path from "node:path";
const root = path.dirname(new URL(import.meta.url).pathname);
export type IdiomaDaCaptura = "pt-BR" | "es";

export function idiomaDaCaptura(): IdiomaDaCaptura {
  const language = process.env.CURSO_IDIOMA ?? "pt-BR";
  if (language !== "pt-BR" && language !== "es")
    throw new Error(
      "CURSO_IDIOMA precisa ser pt-BR ou es; a interface inglesa ainda não é servida pelo produto.",
    );
  return language;
}

export function pastaDaSaida(): string {
  return process.env.CURSO_SAIDA
    ? path.resolve(process.env.CURSO_SAIDA)
    : path.join(root, "saida", ...(idiomaDaCaptura() === "es" ? ["es"] : []));
}

export function commitDaFoto(): string {
  const commit =
    process.env.CURSO_COMMIT_FOTOS ??
    execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  if (!/^[a-f0-9]{40}$/.test(commit))
    throw new Error("CURSO_COMMIT_FOTOS precisa identificar o commit completo do app fotografado.");
  return commit;
}
