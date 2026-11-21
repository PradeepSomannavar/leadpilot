
export const NAMESPACE_DESTE_REPO = "ghcr.io/melgarafael";

export function donoDo(namespace: string): string {
  const partes = namespace.split("/");
  if (partes.length !== 2 || !partes[1]) {
    throw new Error(`namespace precisa ter a forma <registry>/<dono>; recebido: ${namespace}`);
  }
  return partes[1];
}

/** O dono deste repositório, derivado da âncora — ele não é escrito duas vezes. */
export const DONO_DESTE_REPO = donoDo(NAMESPACE_DESTE_REPO);

export function donoConfiavelDoRunner(): string | null {
  if (process.env.GITHUB_ACTIONS !== "true") return null;
  const dono = process.env.GITHUB_REPOSITORY_OWNER?.trim();
  if (!dono) {
    // Falhar fechado na AÇÃO: sem a âncora externa não dá para dizer de quem é a
    // corrida, e deferir por falta de medição seria desarmar o gate no escuro.
    throw new Error(
      "GITHUB_ACTIONS=true sem GITHUB_REPOSITORY_OWNER: sumiu a âncora externa do runner",
    );
  }
  return dono;
}

export function corridaInternaDeFork(): boolean {
  const dono = donoConfiavelDoRunner();
  if (dono === null) return false;
  return dono.toLowerCase() !== DONO_DESTE_REPO.toLowerCase();
}
