import { existsSync, mkdirSync, statSync, symlinkSync } from "node:fs";
import path from "node:path";

const OF_SISTEMA = [
  "bash",
  "sh",
  "env",
  "python3",
  "mktemp",
  "mkdir",
  "rm",
  "tee",
  "grep",
  "sed",
  "head",
  "chmod",
] as const;

const ORIGENS = ["/usr/bin", "/bin"];

function find(name: string): string | null {
  for (const origem of ORIGENS) {
    const candidate = path.join(origem, name);
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

export function binariosDoSistema(destination: string): string {
  mkdirSync(destination, { recursive: true });
  const missing: string[] = [];
  for (const name of OF_SISTEMA) {
    const origem = find(name);
    if (!origem) {
      missing.push(name);
      continue;
    }
    symlinkSync(origem, path.join(destination, name));
  }
  if (missing.length > 0) {
    throw new Error(
      `a fixture do preparo do e2e precisa de ${missing.join(", ")} em ${ORIGENS.join(" ou ")}; ` +
        "sem eles o PATH hermético não reproduz o runner",
    );
  }
  return destination;
}

export const BINARIOS_DO_SISTEMA: readonly string[] = OF_SISTEMA;
