import path from "node:path";

export function withForwardSlashes(caminho: string): string {
  return caminho.split(path.sep).join("/");
}

export function relativeWithForwardSlashes(raiz: string, absoluto: string): string {
  return withForwardSlashes(path.relative(raiz, absoluto));
}
