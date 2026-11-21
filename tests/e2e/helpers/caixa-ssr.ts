export const REVELADOR_DE_CAIXA = /\$R[CRS]\(/;

export function caixasSemRevelador(staged: readonly string[], textosDeScripts: readonly string[]): string[] {
  const reveladores = textosDeScripts.filter((t) => REVELADOR_DE_CAIXA.test(t));
  return staged.filter((id) => !reveladores.some((t) => t.includes(`"${id}"`)));
}
