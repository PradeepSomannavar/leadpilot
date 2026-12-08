export const BOX_REVEALER = /\$R[CRS]\(/;

export function boxesWithoutRevealer(staged: readonly string[], textosDeScripts: readonly string[]): string[] {
  const reveladores = textosDeScripts.filter((t) => BOX_REVEALER.test(t));
  return staged.filter((id) => !reveladores.some((t) => t.includes(`"${id}"`)));
}
