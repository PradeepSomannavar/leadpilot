import path from "node:path";

export function emBarraNormal(caminho: string): string {
  return caminho.split(path.sep).join("/");
}

export function relativoEmBarraNormal(raiz: string, absoluto: string): string {
  return emBarraNormal(path.relative(raiz, absoluto));
}
