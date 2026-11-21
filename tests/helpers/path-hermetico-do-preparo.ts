import { existsSync, mkdirSync, statSync, symlinkSync } from "node:fs";
import path from "node:path";

const DO_SISTEMA = [
  // O passo roda em `bash -e`; os dublês da fixture têm `#!/bin/sh`.
  "bash",
  "sh",
  "env",
  // O `apt-get` dublê é Python (`#!/usr/bin/env python3`), como o `sudo` dublê.
  "python3",
  // `log="$(mktemp)"`, `mkdir -p "$debs/partial"`, `tee "$log"`, o `trap` de rm.
  "mktemp",
  "mkdir",
  "rm",
  "tee",
  // `grep` são as fatias do failover; `sed` e `head` são o roteiro do `timeout`.
  "grep",
  "sed",
  "head",
  "chmod",
] as const;

const ORIGENS = ["/usr/bin", "/bin"];

/** Caminho absoluto do binário no sistema, ou `null` se a máquina não o tem. */
function achar(nome: string): string | null {
  for (const origem of ORIGENS) {
    const candidato = path.join(origem, nome);
    if (existsSync(candidato) && statSync(candidato).isFile()) return candidato;
  }
  return null;
}

export function binariosDoSistema(destino: string): string {
  mkdirSync(destino, { recursive: true });
  const faltando: string[] = [];
  for (const nome of DO_SISTEMA) {
    const origem = achar(nome);
    if (!origem) {
      faltando.push(nome);
      continue;
    }
    symlinkSync(origem, path.join(destino, nome));
  }
  if (faltando.length > 0) {
    throw new Error(
      `a fixture do preparo do e2e precisa de ${faltando.join(", ")} em ${ORIGENS.join(" ou ")}; ` +
        "sem eles o PATH hermético não reproduz o runner",
    );
  }
  return destino;
}

/** Os nomes que o PATH hermético expõe — para o teste afirmar o que ficou de fora. */
export const BINARIOS_DO_SISTEMA: readonly string[] = DO_SISTEMA;
