
export const NAMESPACE_DESTE_REPO = "ghcr.io/melgarafael";

export function donoDo(namespace: string): string {
  const parts = namespace.split("/");
  if (parts.length !== 2 || !parts[1]) {
    throw new Error(`namespace precisa ter a forma <registry>/<dono>; recebido: ${namespace}`);
  }
  return parts[1];
}


export const DONO_DESTE_REPO = donoDo(NAMESPACE_DESTE_REPO);

export function donoConfiavelDoRunner(): string | null {
  if (process.env.GITHUB_ACTIONS !== "true") return null;
  const owner = process.env.GITHUB_REPOSITORY_OWNER?.trim();
  if (!owner) {


    throw new Error(
      "GITHUB_ACTIONS=true sem GITHUB_REPOSITORY_OWNER: sumiu a âncora externa do runner",
    );
  }
  return owner;
}

export function corridaInternaDeFork(): boolean {
  const owner = donoConfiavelDoRunner();
  if (owner === null) return false;
  return owner.toLowerCase() !== DONO_DESTE_REPO.toLowerCase();
}
